#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
//
// apple-push-metadata.mjs — push the local Vatra listing JSONs (store/listing/apple-*.json)
// into App Store Connect over the App Store Connect API, using ~/.copilot/bin/apple-asc.mjs
// as the JWT transport. This script signs nothing: it SPAWNS the helper as a child process.
//
// It reads the four listing files, keeps the ones whose `meta.bundleId` matches --bundle-id,
// resolves the app record + its App Info + its first App Store version, then does a
// find-then-create-or-update (idempotent) write per locale:
//   appInfoLocalizations         : name, subtitle, privacyPolicyUrl
//   appStoreVersionLocalizations : description, keywords, supportUrl, marketingUrl, promotionalText
//   appInfos (relationships)     : primaryCategory + secondaryCategory (one write, not per locale)
//
// It NEVER deletes anything and it NEVER creates the app record — there is no API for that
// (App Store Connect web UI only). If the record does not exist it prints a clear message and exits 1.
//
// Usage:
//   node scripts/ops/apple-push-metadata.mjs                   # DRY-RUN (default): print requests, send nothing
//   node scripts/ops/apple-push-metadata.mjs --apply           # actually send (requires the app record)
//   node scripts/ops/apple-push-metadata.mjs --bundle-id ro.vatra.desktop
//   node scripts/ops/apple-push-metadata.mjs --bundle-id=ro.vatra.home --apply
//
// Field names + the create-vs-update flow verified 2026-12-13 against
// https://developer.apple.com/documentation/appstoreconnectapi :
//   AppInfoLocalization.Attributes               .../appinfolocalization/attributes-data.dictionary
//                                                (locale, name, subtitle, privacyPolicyUrl, privacyPolicyText, privacyChoicesUrl)
//   AppStoreVersionLocalization.Attributes       .../appstoreversionlocalization/attributes-data.dictionary
//                                                (locale, description, keywords, supportUrl, marketingUrl, promotionalText, whatsNew)
//   AppInfo.Relationships                        .../appinfo/relationships-data.dictionary
//                                                (app, appInfoLocalizations, primaryCategory, secondaryCategory, ...)
//   AppInfoLocalizationCreateRequest.Data        .../appinfolocalizationcreaterequest/data-data.dictionary
//                                                (type=appInfoLocalizations, attributes, relationships.appInfo)
//   AppInfoLocalizationUpdateRequest.Data        .../appinfolocalizationupdaterequest/data-data.dictionary
//                                                (type, id, attributes)
//   AppStoreVersionLocalizationCreateRequest.Data .../appstoreversionlocalizationcreaterequest/data-data.dictionary
//                                                (type=appStoreVersionLocalizations, attributes, relationships.appStoreVersion)
//   AppStoreVersionLocalizationUpdateRequest.Data .../appstoreversionlocalizationupdaterequest/data-data.dictionary
//                                                (type, id, attributes)
//   AppStoreVersion.Attributes                   .../appstoreversion/attributes-data.dictionary
//                                                (versionString, platform, appVersionState, ...)
//
// Runbook: docs/runbooks/appstore-connect-submission.md (section "After the app record exists").

import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const listingDir = join(here, "..", "..", "store", "listing");

// The four listing files: [file, surface]. Each carries meta.bundleId + meta.locale.
const LISTING_FILES = [
  "apple-appstore.en.json",
  "apple-appstore.ro.json",
  "apple-macos.en.json",
  "apple-macos.ro.json",
];

// The helper that owns the JWT (never sign here). Overridable for tests.
const HELPER =
  process.env.APPLE_ASC_HELPER || join(homedir(), ".copilot", "bin", "apple-asc.mjs");

// App Store version states in which the version's metadata is editable.
const EDITABLE_VERSION_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY",
  "READY_FOR_REVIEW",
]);

// ---------- args ---------------------------------------------------------------

function parseArgs(argv) {
  const out = { bundleId: "ro.vatra.home", apply: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") out.apply = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--bundle-id") out.bundleId = argv[++i];
    else if (a.startsWith("--bundle-id=")) out.bundleId = a.slice("--bundle-id=".length);
    else if (a === "-h" || a === "--help") {
      console.log(
        "usage: apple-push-metadata.mjs [--bundle-id <id>] [--dry-run | --apply]\n" +
          "  default is --dry-run (prints the requests, sends nothing).",
      );
      process.exit(0);
    } else {
      console.error(`unknown argument: ${a}`);
      process.exit(2);
    }
  }
  if (out.apply && out.dryRun) {
    console.error("--apply and --dry-run are mutually exclusive");
    process.exit(2);
  }
  if (!out.apply) out.dryRun = true; // dry-run is the default
  return out;
}

// ---------- output -------------------------------------------------------------

const out = (s = "") => console.log(s);
const indent = (s, pad) =>
  s
    .split("\n")
    .map((l) => pad + l)
    .join("\n");

// ---------- transport: spawn apple-asc.mjs -------------------------------------

let tmpDir = null;
let tmpN = 0;

function ascCall(method, path, body) {
  const args = [HELPER, method, path];
  if (body !== undefined) {
    const f = join(tmpDir, `body-${++tmpN}.json`);
    writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
    args.push("@" + f);
  }
  const r = spawnSync(process.execPath, args, {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
  if (r.error) return { ok: false, status: null, json: null, stderr: String(r.error.message) };
  let json = null;
  const stdout = (r.stdout || "").trim();
  if (stdout) {
    try {
      json = JSON.parse(stdout);
    } catch {
      json = { raw: stdout };
    }
  }
  const stderr = (r.stderr || "").trim();
  const m = stderr.match(/HTTP (\d+)/);
  const httpStatus = m ? Number(m[1]) : r.status === 0 ? 200 : null;
  return { ok: r.status === 0, status: httpStatus, json, stderr };
}

// A GET that must succeed; returns the parsed JSON or throws.
function get(path) {
  const r = ascCall("GET", path);
  if (!r.ok) {
    throw new Error(`GET ${path} failed (HTTP ${r.status ?? "?"}) ${r.stderr}`);
  }
  return r.json;
}

// A write. In dry-run it only prints; in apply it sends and reports.
function write(method, path, body, summary, label) {
  const rendered = body === undefined ? null : JSON.stringify(body, null, 2);
  if (!DRY_RUN) {
    out(`    ${method} ${path}`);
    if (rendered) out(indent(rendered, "        "));
    summary.push({ label, action: `WOULD ${method}`, detail: path });
    return { dry: true, ok: true };
  }
  const r = ascCall(method, path, body);
  const ok = r.ok;
  out(`    ${ok ? "OK " : "ERR"} ${method} ${path}${ok ? "" : ` (HTTP ${r.status ?? "?"})`}`);
  if (!ok) {
    const errs = r.json?.errors ?? r.json ?? r.stderr;
    out(indent(JSON.stringify(errs).slice(0, 600), "        "));
  }
  summary.push({ label, action: ok ? method : `${method} FAILED`, detail: path });
  return r;
}

// ---------- listing load + helpers ---------------------------------------------

function loadListings(bundleId) {
  const kept = [];
  for (const file of LISTING_FILES) {
    const p = join(listingDir, file);
    if (!existsSync(p)) {
      out(`! missing listing file (skipped): ${file}`);
      continue;
    }
    let data;
    try {
      data = JSON.parse(readFileSync(p, "utf8"));
    } catch (e) {
      out(`! ${file}: JSON parse error - ${e.message}`);
      continue;
    }
    if (data.meta?.bundleId !== bundleId) continue;
    kept.push({ file, data, locale: data.meta?.locale ?? "?" });
  }
  return kept;
}

// Only include an attribute when it holds a non-empty string (never send null → never clear).
function nonEmpty(obj, keys) {
  const o = {};
  for (const k of keys) {
    const v = obj?.[k];
    if (typeof v === "string" && v.length > 0) o[k] = v;
  }
  return o;
}

// Derive an ASC appCategories id from an English category name.
// "Utilities" -> UTILITIES, "Health & Fitness" -> HEALTH_AND_FITNESS.
function categoryIdFromName(name) {
  if (typeof name !== "string" || !name.trim()) return null;
  return name
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function pickVersion(versions) {
  if (!Array.isArray(versions) || versions.length === 0) return null;
  const editable = versions.find((v) =>
    EDITABLE_VERSION_STATES.has(v.attributes?.appVersionState ?? v.attributes?.appStoreState),
  );
  return editable ?? versions[0];
}

// ---------- main ---------------------------------------------------------------

const argv = process.argv.slice(2);
const { bundleId, apply } = parseArgs(argv);
const DRY_RUN = !apply;

const NO_RECORD_MESSAGE =
  `no App Store Connect app record for bundle id "${bundleId}" - ` +
  `GET /v1/apps?filter[bundleId]=${bundleId} returned total 0. ` +
  `Creating the app record is a WEB-UI-ONLY step (there is no API for it): create it in ` +
  `App Store Connect (Apps -> + -> New App, Bundle ID "${bundleId}"), then re-run this ` +
  `command with --apply.`;

function fail(msg) {
  console.error(`\nERROR: ${msg}\n`);
  process.exitCode = 1;
}

async function main() {
  if (!existsSync(HELPER)) {
    fail(`helper not found: ${HELPER} (expected the shared apple-asc.mjs transport)`);
    return;
  }

  tmpDir = mkdtempSync(join(tmpdir(), "vatra-asc-"));
  out("App Store Connect - push listing metadata (Vatra)");
  out(`  helper : ${HELPER}`);
  out(`  bundle : ${bundleId}`);
  out(`  mode   : ${DRY_RUN ? "DRY-RUN (sends nothing)" : "APPLY (writing)"}`);
  out("");

  const listings = loadListings(bundleId);
  if (listings.length === 0) {
    fail(`no listing files in store/listing/ carry meta.bundleId = "${bundleId}"`);
    return;
  }

  // 1. Resolve the app record.
  const apps = get(`/v1/apps?filter[bundleId]=${bundleId}&limit=1&fields[apps]=bundleId,name`);
  const app = apps?.data?.[0];
  if (!app) {
    fail(NO_RECORD_MESSAGE);
    return;
  }
  out(`  app id : ${app.id}  (${app.attributes?.name} - ${app.attributes?.bundleId})`);

  // 2. App Info (app-level, single per platform; take the first).
  const infos = get(`/v1/apps/${app.id}/appInfos?limit=10`);
  const appInfo = infos?.data?.[0];
  if (!appInfo) {
    fail(`app ${app.id} has no App Info (appInfos) - cannot push metadata yet`);
    return;
  }
  out(`  appInfo: ${appInfo.id}`);

  // 3. App Store version (the editable one, else the newest).
  let versionId = null;
  const versions = get(
    `/v1/apps/${app.id}/appStoreVersions?limit=50` +
      `&fields[appStoreVersions]=versionString,platform,appVersionState,appStoreState`,
  );
  const version = pickVersion(versions?.data);
  if (version) {
    versionId = version.id;
    out(
      `  version: ${version.id}  (${version.attributes?.versionString ?? "?"} - ` +
      `${version.attributes?.platform ?? "?"} - ` +
        `${version.attributes?.appVersionState ?? version.attributes?.appStoreState ?? "?"})`,
    );
  } else {
    out("  version: (none yet - version localizations will be skipped until a version exists)");
  }

  // 4. Existing localizations (to decide POST vs PATCH).
  const infoLocs = get(`/v1/appInfos/${appInfo.id}/appInfoLocalizations?limit=50`)?.data ?? [];
  const verLocs = versionId
    ? get(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations?limit=50`)?.data ?? []
    : [];
  const infoLocByLocale = new Map(infoLocs.map((l) => [l.attributes?.locale, l.id]));
  const verLocByLocale = new Map(verLocs.map((l) => [l.attributes?.locale, l.id]));

  // 5. Categories (derived from the en-US listing; one write on appInfo, not per locale).
  const enListing = listings.find((l) => l.locale === "en-US") ?? listings[0];
  const primaryName = enListing.data.availability?.category ?? null;
  const secondaryName = enListing.data.availability?.secondaryCategory ?? null;
  const primaryId = categoryIdFromName(primaryName);
  const secondaryId = categoryIdFromName(secondaryName);
  const categories = get(`/v1/appCategories?limit=200`)?.data ?? [];
  const catById = new Map(categories.map((c) => [c.id, c.attributes?.name]));
  for (const [name, id] of [
    ["primary", primaryId],
    ["secondary", secondaryId],
  ]) {
    if (id && catById.size && !catById.has(id)) {
      out(`! ${name} category "${name === "primary" ? primaryName : secondaryName}" -> id "${id}" not in /v1/appCategories (sending anyway)`);
    }
  }
  out("");

  const summary = [];

  // 6. Per locale: appInfoLocalization then appStoreVersionLocalization.
  for (const l of listings) {
    out(`Locale ${l.locale}  (${l.file})`);
    const d = l.data;

    // --- appInfoLocalization: name, subtitle, privacyPolicyUrl ---
    const infoAttrs = nonEmpty(
      {
        name: d.name,
        subtitle: d.subtitle,
        privacyPolicyUrl: d.urls?.privacyPolicyUrl,
      },
      ["name", "subtitle", "privacyPolicyUrl"],
    );
    const existingInfoId = infoLocByLocale.get(l.locale);
    if (existingInfoId) {
      write(
        "PATCH",
        `/v1/appInfoLocalizations/${existingInfoId}`,
        { data: { type: "appInfoLocalizations", id: existingInfoId, attributes: infoAttrs } },
        summary,
        `${l.locale}:appInfoLocalization`,
      );
    } else {
      write(
        "POST",
        "/v1/appInfoLocalizations",
        {
          data: {
            type: "appInfoLocalizations",
            attributes: { locale: l.locale, ...infoAttrs },
            relationships: { appInfo: { data: { type: "appInfos", id: appInfo.id } } },
          },
        },
        summary,
        `${l.locale}:appInfoLocalization`,
      );
    }

    // --- appStoreVersionLocalization: description, keywords, supportUrl, marketingUrl, promotionalText ---
    if (!versionId) {
      out("    (no App Store version - skipped appStoreVersionLocalization)");
      summary.push({ label: `${l.locale}:versionLocalization`, action: "SKIP", detail: "no version" });
    } else {
      const verAttrs = nonEmpty(
        {
          description: d.description,
          keywords: d.keywords,
          supportUrl: d.urls?.supportUrl,
          marketingUrl: d.urls?.marketingUrl, // null → omitted → never cleared
          promotionalText: d.promotionalText,
        },
        ["description", "keywords", "supportUrl", "marketingUrl", "promotionalText"],
      );
      const existingVerId = verLocByLocale.get(l.locale);
      if (existingVerId) {
        write(
          "PATCH",
          `/v1/appStoreVersionLocalizations/${existingVerId}`,
          { data: { type: "appStoreVersionLocalizations", id: existingVerId, attributes: verAttrs } },
          summary,
          `${l.locale}:versionLocalization`,
        );
      } else {
        write(
          "POST",
          "/v1/appStoreVersionLocalizations",
          {
            data: {
              type: "appStoreVersionLocalizations",
              attributes: { locale: l.locale, ...verAttrs },
              relationships: {
                appStoreVersion: { data: { type: "appStoreVersions", id: versionId } },
              },
            },
          },
          summary,
          `${l.locale}:versionLocalization`,
        );
      }
    }
  }

  // 7. Categories: one PATCH on the appInfo.
  out("");
  out("Category");
  if (primaryId) {
    const rel = { primaryCategory: { data: { type: "appCategories", id: primaryId } } };
    if (secondaryId) rel.secondaryCategory = { data: { type: "appCategories", id: secondaryId } };
    write(
      "PATCH",
      `/v1/appInfos/${appInfo.id}`,
      { data: { type: "appInfos", id: appInfo.id, relationships: rel } },
      summary,
      "appInfo:category",
    );
  } else {
    out("    (no availability.category in the listing - skipped)");
    summary.push({ label: "appInfo:category", action: "SKIP", detail: "no category in listing" });
  }

  // 8. Summary.
  out("");
  out("Summary");
  out("-------");
  for (const s of summary) {
    out(`  ${s.label.padEnd(34)} ${s.action.padEnd(12)} ${s.detail}`);
  }
  out("-------");
  out(
    DRY_RUN
      ? "DRY-RUN complete - nothing was sent. Re-run with --apply once the app record exists."
      : "APPLY complete - re-run with --dry-run to confirm it now reports updates (PATCH), not creates (POST).",
  );

  if (process.exitCode === 1) {
    out("");
    out("RESULT: FAIL - see the messages above.");
  }
}

main()
  .catch((e) => {
    console.error(`\nERROR: ${String(e.message || e)}\n`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (tmpDir) {
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  });
