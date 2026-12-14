#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
//
// appstore-shots.mjs — upload App Store screenshots into App Store Connect, so the owner never has to
// drag files in the web console. Two records: iOS `ro.vatra.home` (store/graphics/appstore/*.png) and
// macOS `ro.vatra.desktop` (mac-<locale>.png at 1440x900, APP_DESKTOP) — pick one with `--bundle-id`.
//
// It talks to the App Store Connect API directly (no console, no Xcode). Credentials
// mirror ~/.copilot/bin/apple-asc.mjs exactly (same four GCP Secret Manager secrets in
// project dragos-devcloud, same ES256 JWT with aud appstoreconnect-v1 and a 15-min
// expiry, same Windows gcloud invocation via `cmd.exe /d /c gcloud ...`). It does NOT
// import that file — it lives outside the repo.
//
// The upload is the 3-step media flow that is NOT a plain API call:
//   1. POST /v1/appScreenshots {fileSize, fileName} + appScreenshotSet relationship
//      -> the response carries uploadOperations[{method,url,length,offset,requestHeaders}]
//   2. PUT each byte range to the presigned url with the EXACT requestHeaders ASC returned
//      (+ Content-Length)
//   3. PATCH /v1/appScreenshots/{id} {uploaded:true, sourceFileChecksum:<md5 hex>}
// Skipping step 3 leaves the asset UPLOAD_FAILED forever.
//
// Usage:
//   node scripts/ops/appstore-shots.mjs --list [--json]
//   node scripts/ops/appstore-shots.mjs --upload [--apply] [--bundle-id <id>] [--dir <path>] [--slot <id>] [--locale <l>] [--replace] [--json]
//   node scripts/ops/appstore-shots.mjs --help
//
// Dry-run is the DEFAULT for --upload: reads are performed (they change nothing) and every
// write is printed with method + path + a short body digest, but nothing is sent.
// Exit codes: 0 ok, 1 API/HTTP error (status + body printed), 2 usage error.
//
// The HTTP layer is injected so the request sequence is unit-testable with no network:
//   import { run } from "./appstore-shots.mjs";
//   await run({ fetchImpl, credentials, files, log, apply: true });
// main() wires the real fetch, real credentials and the files on disk.

import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";

export const API = "https://api.appstoreconnect.apple.com";
const SECRETS_PROJECT = process.env.APPLE_SECRETS_PROJECT || "dragos-devcloud";

// --------------------------------------------------------------------------------------
// Mapping table (ONE place). Display-type + reference canvas per screenshot slot.
// displayType values are the App Store Connect ScreenshotDisplayType enum members that
// cover each surface for THIS app. If the API rejects one it prints its own error body
// verbatim (it lists the accepted values) — that is never swallowed.
// --------------------------------------------------------------------------------------
export const SLOTS = {
  "iphone-6.9": { displayType: "APP_IPHONE_67", canvas: [1320, 2868], label: 'iPhone 6.9"', prefix: "iphone-6.9" },
  "ipad-13": { displayType: "APP_IPAD_PRO_3GEN_129", canvas: [2064, 2752], label: 'iPad 13"', prefix: "ipad-13" },
  watch: { displayType: "APP_WATCH_SERIES_10", canvas: [416, 496], label: "Apple Watch 46 mm", prefix: "watch" },
  // The Mac App Store leg is a SEPARATE record (ro.vatra.desktop) whose shots are 1440x900 and whose
  // files are named `mac-<locale>.png` (the capture script writes them that way) — hence `prefix`.
  macos: { displayType: "APP_DESKTOP", canvas: [1440, 900], label: "Mac", prefix: "mac" },
};

// Per-recordin config: which slots and which listing files belong to it. iOS (`ro.vatra.home`) and macOS
// (`ro.vatra.desktop`) are TWO app records with different bundle ids, screenshots and listings, so the
// uploader must be told which one it is working on (`--bundle-id`).
export const BUNDLES = {
  "ro.vatra.home": {
    slots: ["iphone-6.9", "ipad-13", "watch"],
    listings: ["apple-appstore.en.json", "apple-appstore.ro.json"],
    listingPrefix: "apple-appstore.",
  },
  "ro.vatra.desktop": {
    slots: ["macos"],
    listings: ["apple-macos.en.json", "apple-macos.ro.json"],
    listingPrefix: "apple-macos.",
  },
};

// Listing files that define the iOS app's locales (kept for callers/tests that name them directly).
export const LISTING_FILES = ["apple-appstore.en.json", "apple-appstore.ro.json"];

// App Store version states in which App Store version metadata (incl. screenshots) is editable.
export const EDITABLE_VERSION_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY",
  "READY_FOR_REVIEW",
]);

// --------------------------------------------------------------------------------------
// Credentials + JWT (mirrors ~/.copilot/bin/apple-asc.mjs).
// --------------------------------------------------------------------------------------

function defaultExec(argv) {
  const [bin, args] =
    process.platform === "win32"
      ? ["cmd.exe", ["/d", "/c", ...argv]]
      : [argv[0], argv.slice(1)];
  return execFileSync(bin, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/** Read the four ASC secrets from GCP Secret Manager (never printed). */
export function loadCredentials(exec = defaultExec) {
  const secret = (name) => {
    const env = process.env[name.toUpperCase().replace(/-/g, "_")];
    if (env) return env.trim();
    return exec([
      "gcloud",
      "secrets",
      "versions",
      "access",
      "latest",
      `--secret=${name}`,
      `--project=${SECRETS_PROJECT}`,
    ]).trim();
  };
  return {
    keyId: secret("apple-asc-key-id"),
    issuer: secret("apple-asc-issuer"),
    privateKey: secret("apple-asc-key-p8"),
    teamId: secret("apple-team-id"),
  };
}

const b64u = (b) => Buffer.from(b).toString("base64url");

/** Build a 15-minute ES256 JWT for App Store Connect. */
export function ascJwt(
  { keyId, issuer, privateKey },
  { now = Math.floor(Date.now() / 1000), expiresIn = 15 * 60 } = {},
) {
  const head = b64u(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const body = b64u(
    JSON.stringify({ iss: issuer, iat: now, exp: now + expiresIn, aud: "appstoreconnect-v1" }),
  );
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), {
    key: createPrivateKey(privateKey),
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${body}.${b64u(sig)}`;
}

/** A credentials object may carry a ready `token` (tests) or the four key fields (real run). */
function resolveToken(credentials) {
  if (credentials?.token) return credentials.token;
  return ascJwt(credentials);
}

// --------------------------------------------------------------------------------------
// Errors
// --------------------------------------------------------------------------------------

export class ApiError extends Error {
  constructor(status, body, what = "request") {
    super(`${what} failed: HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body ?? "";
  }
}

const md5hex = (buf) => createHash("md5").update(buf).digest("hex");
const sha12 = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const bodyDigest = (obj) => {
  const s = JSON.stringify(obj);
  return `sha256:${sha12(s)} len=${Buffer.byteLength(s)}`;
};

function expectOk(res, what) {
  if (res.status >= 400) {
    throw new ApiError(res.status, res.text ?? JSON.stringify(res.json ?? {}), what);
  }
  return res;
}

// --------------------------------------------------------------------------------------
// HTTP client (fetch injected; Authorization header built once).
// --------------------------------------------------------------------------------------

function makeClient({ fetchImpl, token, log, apply }) {
  const abs = (p) => (p.startsWith("http") ? p : API + p);

  async function request(method, path, body) {
    const isWrite = method !== "GET";
    const digest = body === undefined ? "" : bodyDigest(body);
    if (isWrite && !apply) {
      log(`DRY-RUN ${method} ${path}${digest ? ` body=${digest}` : ""}`);
      return { dryRun: true, status: 0, json: {}, text: "" };
    }
    const res = await fetchImpl(abs(path), {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    log(`${method} ${path} -> ${res.status}${digest ? ` body=${digest}` : ""}`);
    return { dryRun: false, status: res.status, json, text };
  }

  return { request, abs };
}

// --------------------------------------------------------------------------------------
// Read helpers
// --------------------------------------------------------------------------------------

async function findApp(client, bundleId) {
  const res = expectOk(
    await client.request(
      "GET",
      `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&fields[apps]=name,bundleId,primaryLocale`,
    ),
    "list apps",
  );
  return (res.json.data || [])[0] || null;
}

async function listVersions(client, appId) {
  const res = expectOk(
    await client.request(
      "GET",
      `/v1/apps/${appId}/appStoreVersions?fields[appStoreVersions]=versionString,platform,appStoreState,createdDate&limit=50`,
    ),
    "list versions",
  );
  return res.json.data || [];
}

async function listLocalizations(client, versionId) {
  const res = expectOk(
    await client.request(
      "GET",
      `/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale&limit=50`,
    ),
    "list localizations",
  );
  return res.json.data || [];
}

async function listSets(client, locId) {
  const res = expectOk(
    await client.request(
      "GET",
      `/v1/appStoreVersionLocalizations/${locId}/appScreenshotSets?fields[appScreenshotSets]=screenshotDisplayType`,
    ),
    "list screenshot sets",
  );
  return res.json.data || [];
}

async function listScreenshots(client, setId) {
  const res = expectOk(
    await client.request(
      "GET",
      `/v1/appScreenshotSets/${setId}/appScreenshots?fields[appScreenshots]=fileName,fileSize&limit=200`,
    ),
    "list screenshots",
  );
  return res.json.data || [];
}

function pickVersion(versions) {
  const t = (v) => Date.parse(v.attributes.createdDate || 0) || 0;
  const editable = versions.filter((v) => EDITABLE_VERSION_STATES.has(v.attributes.appStoreState));
  if (editable.length) return editable.sort((a, b) => t(b) - t(a))[0];
  return versions.slice().sort((a, b) => t(b) - t(a))[0] || null;
}

// --------------------------------------------------------------------------------------
// --list
// --------------------------------------------------------------------------------------

async function listAll({ client, app, log, json }) {
  const versions = await listVersions(client, app.id);
  const localizations = [];
  for (const v of versions) {
    const locs = await listLocalizations(client, v.id);
    const places = [];
    for (const l of locs) {
      const sets = await listSets(client, l.id);
      const detail = [];
      for (const s of sets) {
        const shots = await listScreenshots(client, s.id);
        detail.push({
          id: s.id,
          displayType: s.attributes.screenshotDisplayType,
          count: shots.length,
          shots: shots.map((x) => ({ id: x.id, fileName: x.attributes.fileName, fileSize: x.attributes.fileSize })),
        });
      }
      places.push({ id: l.id, locale: l.attributes.locale, sets: detail });
    }
    localizations.push({
      id: v.id,
      versionString: v.attributes.versionString,
      platform: v.attributes.platform,
      appStoreState: v.attributes.appStoreState,
      localizations: places,
    });
  }

  if (!json) {
    log(`app ${app.attributes.name} (${app.attributes.bundleId}) id=${app.id}`);
    for (const v of localizations) {
      log(`version ${v.versionString} ${v.platform} ${v.appStoreState} id=${v.id}`);
      if (!v.localizations.length) log("  (no localizations)");
      for (const l of v.localizations) {
        log(`  locale ${l.locale} id=${l.id}`);
        if (!l.sets.length) log("    (no screenshot sets)");
        for (const s of l.sets) log(`    set ${s.displayType} shots=${s.count} id=${s.id}`);
      }
    }
  }
  return { exit: 0, app: { id: app.id, ...app.attributes }, versions: localizations };
}

// --------------------------------------------------------------------------------------
// --upload
// --------------------------------------------------------------------------------------

async function uploadFile({ client, fetchImpl, log, apply, replace, set, file }) {
  const { fileName, bytes } = file;
  // Idempotency: skip a screenshot that already has the same fileName + fileSize.
  const existing = await listScreenshots(client, set.id);
  const match = existing.find(
    (s) =>
      s.attributes.fileName === fileName &&
      Number(s.attributes.fileSize) === bytes.length,
  );
  if (match) {
    if (!replace) {
      log(`  skip ${fileName} (already present id=${match.id}, fileSize=${bytes.length})`);
      return { skipped: true, id: match.id };
    }
    log(`  replace ${fileName}: DELETE existing id=${match.id}`);
    const del = await client.request("DELETE", `/v1/appScreenshots/${match.id}`);
    if (del.dryRun) {
      log(`  DRY-RUN would re-upload ${fileName} afterwards`);
      return { replacedDryRun: true };
    }
    expectOk(del, `delete screenshot ${match.id}`);
  }

  // 1. create the asset record.
  const created = await client.request("POST", "/v1/appScreenshots", {
    data: {
      type: "appScreenshots",
      attributes: { fileName, fileSize: bytes.length },
      relationships: {
        appScreenshotSet: { data: { type: "appScreenshotSets", id: set.id } },
      },
    },
  });
  if (created.dryRun) {
    log(`  DRY-RUN would then PUT its uploadOperations and PATCH uploaded:true sourceFileChecksum=${md5hex(bytes)}`);
    return { dryRun: true };
  }
  expectOk(created, "create screenshot");
  const id = created.json.data?.id;
  if (!id) throw new ApiError(created.status, created.text, "create screenshot (no id in response)");

  // 2. PUT each byte range to its own presigned url, with the exact headers ASC returned.
  const ops = created.json.data.attributes?.uploadOperations || [];
  if (!ops.length) throw new ApiError(created.status, created.text, "create screenshot (no uploadOperations)");
  for (const op of ops) {
    const offset = op.offset ?? 0;
    const length = op.length ?? bytes.length - offset;
    const slice = bytes.subarray(offset, offset + length);
    const headers = Object.fromEntries((op.requestHeaders || []).map((h) => [h.name, h.value]));
    if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-length")) {
      headers["Content-Length"] = String(slice.length);
    }
    const res = await fetchImpl(op.url, { method: op.method || "PUT", headers, body: slice });
    const text = await res.text();
    if (res.status >= 400) throw new ApiError(res.status, text, `upload chunk @${offset}`);
    log(`  PUT ${op.url} @${offset}+${slice.length} -> ${res.status}`);
  }

  // 3. commit the asset as uploaded with its md5.
  const checksum = md5hex(bytes);
  const patched = await client.request("PATCH", `/v1/appScreenshots/${id}`, {
    data: { type: "appScreenshots", id, attributes: { uploaded: true, sourceFileChecksum: checksum } },
  });
  expectOk(patched, "commit screenshot");
  log(`  committed ${fileName} id=${id} md5=${checksum}`);
  return { id, uploaded: true };
}

async function uploadAll(opts) {
  const { client, fetchImpl, log, app, files, apply, replace, json, only } = opts;
  const versions = await listVersions(client, app.id);
  const version = pickVersion(versions);
  if (!version) {
    log(`no App Store version found for ${app.attributes.bundleId} — create one in App Store Connect first`);
    return { exit: 1, app: { id: app.id, ...app.attributes } };
  }
  const localizations = await listLocalizations(client, version.id);
  const locIdFor = (locale) => localizations.find((l) => l.attributes.locale === locale)?.id;

  const wanted = files.filter(
    (f) => (!only.slot || f.slotId === only.slot) && (!only.locale || f.locale === only.locale),
  );

  if (!json) {
    log(`app ${app.attributes.name} (${app.attributes.bundleId}) id=${app.id}`);
    log(
      `version ${version.attributes.versionString} ${version.attributes.platform} ${version.attributes.appStoreState} id=${version.id}`,
    );
  }

  const touched = [];
  for (const file of wanted) {
    const { slotId, displayType, locale } = file;
    const locId = locIdFor(locale);
    if (!locId) {
      log(`✗ no localization "${locale}" on version ${version.id} — skipping ${file.fileName}`);
      throw new ApiError(404, "", `missing localization ${locale}`);
    }
    if (!json) log(`locale ${locale} id=${locId} slot ${slotId} (${displayType})`);

    let set = (await listSets(client, locId)).find(
      (s) => s.attributes.screenshotDisplayType === displayType,
    );
    if (!set) {
      const created = await client.request("POST", "/v1/appScreenshotSets", {
        data: {
          type: "appScreenshotSets",
          attributes: { screenshotDisplayType: displayType },
          relationships: {
            appStoreVersionLocalization: {
              data: { type: "appStoreVersionLocalizations", id: locId },
            },
          },
        },
      });
      if (created.dryRun) {
        log(`  DRY-RUN would create set ${displayType} for ${locale}`);
        touched.push({ locale, displayType, created: true, dryRun: true });
        continue;
      }
      expectOk(created, `create screenshot set ${displayType}`);
      set = created.json.data;
      log(`  created set ${displayType} id=${set.id}`);
    } else {
      log(`  set ${displayType} id=${set.id}`);
    }

    const result = await uploadFile({ client, fetchImpl, log, apply, replace, set, file });
    touched.push({ locale, displayType, setId: set.id, ...result });
  }

  return {
    exit: 0,
    app: { id: app.id, ...app.attributes },
    version: { id: version.id, ...version.attributes },
    touched,
  };
}

// --------------------------------------------------------------------------------------
// run — the injected entry point
// --------------------------------------------------------------------------------------

// The console steps for the ONE thing this tool cannot do: create the app record. There is no API
// for it, so an operator has to do it by hand — and the failure mode of NOT saying what to do is a
// bare "create it in the console first" that leaves the next reader searching. The SKUs are the
// ones docs/runbooks/appstore-connect-submission.md proposes (they are private and only need to be
// unique in the account); the platform is what the record needs to exist under.
const RECORD_HINTS = {
  "ro.vatra.home": { platform: "iOS", sku: "vatra-ios" },
  "ro.vatra.desktop": { platform: "macOS", sku: "vatra-macos" },
};

/** The numbered console steps for a missing app record, as printable lines. */
export function recordSteps(bundleId) {
  const hint = RECORD_HINTS[bundleId] ?? { platform: "iOS", sku: "<unique in the account>" };
  return [
    `  ${bundleId} does not exist in App Store Connect yet, and there is no API to create it. In the console:`,
    `    1. appstoreconnect.apple.com -> Apps -> the "+" -> New App`,
    `    2. Platform: ${hint.platform}    Name: Vatra    Primary language: English (U.S.)`,
    `    3. Bundle ID: choose ${bundleId} from the dropdown (absent from the list? register it first`,
    `       under Certificates, Identifiers & Profiles -> Identifiers)`,
    `    4. SKU: ${hint.sku} (private, unique inside the account)    Access: Full Access`,
    `    5. Save — then re-run this command; --list will find the record.`,
  ];
}

/**
 * @param {object} opts
 * @param {typeof fetch} opts.fetchImpl
 * @param {{token?:string, keyId?:string, issuer?:string, privateKey?:string}} opts.credentials
 * @param {Array<{slotId:string, displayType:string, locale:string, fileName:string, bytes:Buffer}>} opts.files
 * @param {(line:string)=>void} [opts.log]
 * @param {"list"|"upload"} [opts.mode]
 * @param {boolean} [opts.apply]           send writes (default false = dry-run)
 * @param {boolean} [opts.replace]         delete an existing same-name screenshot first
 * @param {string}  [opts.bundleId]
 * @param {{slot?:string, locale?:string}} [opts.only]
 * @param {boolean} [opts.json]
 * @returns {Promise<{exit:number}>}
 */
export async function run(opts) {
  const {
    fetchImpl,
    credentials,
    files = [],
    log = () => {},
    mode = "upload",
    apply = false,
    replace = false,
    bundleId = "ro.vatra.home",
    only = {},
    json = false,
  } = opts;

  const token = resolveToken(credentials);
  const client = makeClient({ fetchImpl, token, log, apply });

  try {
    const app = await findApp(client, bundleId);
    if (!app) {
      log(`no App Store Connect app record for ${bundleId} — create it in the console first`);
      // Print what to DO, then stop: nothing below this line runs, so no screenshot is created,
      // uploaded or committed while the record is missing (the suite proves the write count is 0).
      for (const line of recordSteps(bundleId)) log(line);
      return { exit: 1 };
    }
    if (mode === "list") return await listAll({ client, app, log, json });
    return await uploadAll({ client, fetchImpl, log, app, files, apply, replace, json, only });
  } catch (e) {
    if (e instanceof ApiError) {
      log(`✗ HTTP ${e.status} (${e.message})`);
      if (e.body) log(e.body); // the API's own error body, verbatim
      return { exit: 1 };
    }
    throw e;
  }
}

// --------------------------------------------------------------------------------------
// main — wires real fetch, real credentials, files on disk.
// --------------------------------------------------------------------------------------

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const graphicsDir = join(repoRoot, "store", "graphics", "appstore");
const listingDir = join(repoRoot, "store", "listing");

export function loadLocales(dir = listingDir, bundleId = "ro.vatra.home") {
  const cfg = BUNDLES[bundleId] ?? BUNDLES["ro.vatra.home"];
  const out = [];
  for (const file of cfg.listings) {
    const path = join(dir, file);
    if (!existsSync(path)) continue;
    const json = JSON.parse(readFileSync(path, "utf8"));
    const locale = json?.meta?.locale;
    const suffix = file.replace(cfg.listingPrefix, "").replace(/\.json$/, "");
    if (locale) out.push({ locale, suffix });
  }
  return out;
}

/** Build the upload descriptors from disk: every (slot, locale) that has a PNG. */
export function discoverFiles(dir = graphicsDir, bundleId = "ro.vatra.home", slotTable = SLOTS) {
  const cfg = BUNDLES[bundleId] ?? BUNDLES["ro.vatra.home"];
  const locales = loadLocales(listingDir, bundleId);
  const files = [];
  const missing = [];
  for (const slotId of cfg.slots) {
    const spec = slotTable[slotId];
    if (!spec) continue;
    const prefix = spec.prefix ?? slotId;
    for (const { locale, suffix } of locales) {
      const fileName = `${prefix}-${suffix}.png`;
      const path = join(dir, fileName);
      if (!existsSync(path)) {
        missing.push({ slotId, locale, fileName, path });
        continue;
      }
      files.push({ slotId, displayType: spec.displayType, locale, fileName, bytes: readFileSync(path) });
    }
  }
  return { files, missing };
}

/**
 * The order of the files in a set is what a shopper sees, and `store/graphics/appstore/shots.json` owns
 * it (validated by `scripts/store-shots/order.mjs`). Reorder the upload to match: slots in `$order`, then
 * each slot's own list, then each locale's list. Files the manifest does not name keep their discovery
 * order after the named ones, so a file can never be dropped by an outdated manifest.
 */
export function orderFiles(files, manifestPath = join(graphicsDir, "shots.json")) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return files; // no manifest (or an unreadable one): discovery order, never an error
  }
  const slots = manifest?.slots ?? {};
  const slotOrder = Array.isArray(manifest?.$order)
    ? [...manifest.$order, ...Object.keys(slots).filter((k) => !manifest.$order.includes(k))]
    : Object.keys(slots);
  const rank = new Map();
  let i = 0;
  for (const slot of slotOrder) {
    for (const list of Object.values(slots[slot]?.locales ?? {})) {
      for (const entry of list ?? []) {
        const file = entry?.file;
        if (file && !rank.has(file)) rank.set(file, i++);
      }
    }
  }
  if (!rank.size) return files;
  return files
    .map((f, idx) => ({ f, idx, r: rank.has(f.fileName) ? rank.get(f.fileName) : Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.r - b.r || a.idx - b.idx)
    .map((x) => x.f);
}

function parseArgs(argv) {
  const out = { mode: null, apply: false, replace: false, json: false, slot: null, locale: null, dir: null, bundleId: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") out.mode = "list";
    else if (a === "--upload") out.mode = out.mode || "upload";
    else if (a === "--apply") out.apply = true;
    else if (a === "--replace") out.replace = true;
    else if (a === "--json") out.json = true;
    else if (a === "--slot") out.slot = argv[++i];
    else if (a.startsWith("--slot=")) out.slot = a.slice("--slot=".length);
    else if (a === "--locale") out.locale = argv[++i];
    else if (a.startsWith("--locale=")) out.locale = a.slice("--locale=".length);
    else if (a === "--dir") out.dir = argv[++i];
    else if (a.startsWith("--dir=")) out.dir = a.slice("--dir=".length);
    else if (a === "--bundle-id") out.bundleId = argv[++i];
    else if (a.startsWith("--bundle-id=")) out.bundleId = a.slice("--bundle-id=".length);
    else if (a === "-h" || a === "--help") out.help = true;
    else {
      console.error(`unknown argument: ${a}`);
      process.exit(2);
    }
  }
  if (out.slot && !SLOTS[out.slot]) {
    console.error(`unknown slot "${out.slot}" — one of: ${Object.keys(SLOTS).join(", ")}`);
    process.exit(2);
  }
  if (out.bundleId && !BUNDLES[out.bundleId]) {
    console.error(`unknown bundle id "${out.bundleId}" — one of: ${Object.keys(BUNDLES).join(", ")}`);
    process.exit(2);
  }
  return out;
}

const USAGE = `usage: node scripts/ops/appstore-shots.mjs <command> [options]

  --list                     read-only: app id, versions + states, per-locale localizations,
                             and the appScreenshotSets that already exist (displayType + count)
  --upload                   upload the committed screenshots (DRY-RUN by default)
    --apply                  actually send the writes
    --bundle-id <id>         which app record: ${Object.keys(BUNDLES).join(" | ")}
    --slot <id>              only one slot: ${Object.keys(SLOTS).join(" | ")}
    --locale <l>             only one locale (e.g. en-US | ro)
    --dir <path>             source dir (default store/graphics/appstore; use
                 store/graphics/appstore/captioned for the framed set)
    --replace                delete a same-name screenshot before re-uploading
  --json                     machine-readable output
  --help                     this message

Exit codes: 0 ok, 1 API/HTTP error (status + body printed), 2 usage error.`;

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  if (args.help || !args.mode) {
    console.log(USAGE);
    process.exit(args.help ? 0 : 2);
  }

  const log = (line = "") => console.log(line);

  let files = [];
  if (args.mode === "upload") {
    const bundleId = args.bundleId || "ro.vatra.home";
    const dir = args.dir ? resolve(repoRoot, args.dir) : graphicsDir;
    const { files: found, missing } = discoverFiles(dir, bundleId);
    files = orderFiles(found);
    for (const m of missing) {
      log(`! missing ${m.fileName} for slot ${m.slotId} (${m.locale}) — not uploaded`);
    }
    if (!found.length) {
      log(`no screenshots found under ${relative(repoRoot, dir)} — nothing to upload`);
      process.exit(1);
    }
    if (args.slot && !found.some((f) => f.slotId === args.slot)) {
      log(`no committed file for slot ${args.slot} — nothing to upload`);
      process.exit(1);
    }
  }

  const credentials = loadCredentials();
  const result = await run({
    fetchImpl: fetch,
    credentials,
    bundleId: args.bundleId || "ro.vatra.home",
    files,
    log,
    mode: args.mode,
    apply: args.apply,
    replace: args.replace,
    only: { slot: args.slot, locale: args.locale },
    json: args.json,
  });

  if (args.json) console.log(JSON.stringify(result, null, 2));
  process.exit(result.exit ?? 0);
}

const isMain =
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.argv[1]?.endsWith("appstore-shots.mjs");

if (isMain) {
  main().catch((e) => {
    console.error(`✗ ${e.message || e}`);
    process.exit(1);
  });
}
