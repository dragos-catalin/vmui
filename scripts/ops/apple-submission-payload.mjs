#!/usr/bin/env node
// App Store Connect submission payload — build, validate and print.
//
// Reads the four Apple listing JSONs in store/listing/ and emits the exact field set
// App Store Connect expects, failing LOUDLY (exit 1) on a missing required field, an
// over-limit string, a keyword list with spaces next to a comma, or a non-https URL.
//
//   node scripts/ops/apple-submission-payload.mjs          # human report + verdict
//   node scripts/ops/apple-submission-payload.mjs --json   # machine payload on stdout
//   node scripts/ops/apple-submission-payload.mjs --json --pretty
//
// Dependency-free Node ESM. Limits verified 2026-12-13 against developer.apple.com
// (see docs/runbooks/appstore-connect-submission.md for the source URLs):
//   name <= 30, subtitle <= 30, promotionalText <= 170   -> .../app-store/product-page/
//   description <= 4000, keywords <= 100 (bytes)         -> .../reference/app-information/platform-version-information
//
// The four files:
//   apple-appstore.en.json  apple-appstore.ro.json   (iOS / iPadOS / watchOS, one app record)
//   apple-macos.en.json     apple-macos.ro.json      (Mac App Store, a SEPARATE app record)

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const listingDir = join(here, "..", "..", "store", "listing");

// [file, surface, locale]
const FILES = [
  ["apple-appstore.en.json", "iOS", "en-US"],
  ["apple-appstore.ro.json", "iOS", "ro"],
  ["apple-macos.en.json", "macOS", "en-US"],
  ["apple-macos.ro.json", "macOS", "ro"],
];

// Apple field limits. `bytes` uses UTF-8 length (Apple states keywords as "100 bytes").
const LIMITS = {
  name: { max: 30 },
  subtitle: { max: 30 },
  promotionalText: { max: 170 },
  description: { max: 4000 },
  keywords: { max: 100, bytes: true },
};

// Required string fields (Apple rejects a submission without these).
const REQUIRED = ["name", "subtitle", "description", "keywords"];
// URLs Apple crawls; both are required to be live https pages.
const REQUIRED_URLS = ["privacyPolicyUrl", "supportUrl"];
// Optional URLs — may be null, but if present must be https.
const OPTIONAL_URLS = ["marketingUrl", "accountDeletionUrl"];

const arg = (flag) => process.argv.includes(flag);

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exitCode = 1;
}

function isHttpsUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

function bytes(s) {
  return Buffer.byteLength(s, "utf8");
}

const listings = [];
const rows = [];

for (const [file, surface, locale] of FILES) {
  const path = join(listingDir, file);
  if (!existsSync(path)) {
    fail(`missing listing file: ${file}`);
    continue;
  }
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    fail(`${file}: JSON parse error — ${e.message}`);
    continue;
  }

  // --- required strings + limits -------------------------------------------------
  for (const field of REQUIRED) {
    const value = data[field];
    if (typeof value !== "string" || value.trim() === "") {
      fail(`${file}: missing required field "${field}"`);
    }
  }
  for (const [field, lim] of Object.entries(LIMITS)) {
    const value = data[field];
    if (typeof value !== "string") continue; // already reported by REQUIRED
    const n = lim.bytes ? bytes(value) : value.length;
    const unit = lim.bytes ? "bytes" : "chars";
    const ok = n <= lim.max;
    if (!ok) fail(`${file}: "${field}" is ${n} ${unit} (max ${lim.max})`);
    rows.push([file, field, `${n}/${lim.max} ${unit}`, ok ? "ok" : "OVER"]);
  }

  // --- keywords format: comma-separated, no spaces next to a comma ----------------
  if (typeof data.keywords === "string") {
    if (/\s,|,\s/.test(data.keywords)) {
      fail(`${file}: "keywords" has a space next to a comma (must be "a,b,c")`);
    }
    if (data.keywords.split(",").some((k) => k.trim() === "")) {
      fail(`${file}: "keywords" has an empty term`);
    }
  }

  // --- URLs ----------------------------------------------------------------------
  const urls = data.urls ?? {};
  for (const key of REQUIRED_URLS) {
    if (!isHttpsUrl(urls[key])) fail(`${file}: urls.${key} is missing or not an https URL`);
  }
  for (const key of OPTIONAL_URLS) {
    const v = urls[key];
    if (v !== null && v !== undefined && !isHttpsUrl(v)) {
      fail(`${file}: urls.${key} is set but not an https URL (use null to omit)`);
    }
  }
  if (urls.intendedDomain && !isHttpsUrl(urls.intendedDomain)) {
    fail(`${file}: urls.intendedDomain is not an https URL`);
  }

  listings.push({
    file,
    surface,
    locale,
    bundleId: data.meta?.bundleId ?? null,
    sku: data.meta?.sku ?? null,
    name: data.name,
    subtitle: data.subtitle,
    keywords: data.keywords,
    promotionalText: data.promotionalText ?? null,
    description: data.description,
    urls: {
      privacyPolicyUrl: urls.privacyPolicyUrl ?? null,
      supportUrl: urls.supportUrl ?? null,
      marketingUrl: urls.marketingUrl ?? null,
      accountDeletionUrl: urls.accountDeletionUrl ?? null,
      intendedDomain: urls.intendedDomain ?? null,
    },
    availability: data.availability ?? null,
  });
}

const payload = {
  generatedAt: new Date().toISOString(),
  note: "iOS/iPadOS/watchOS share one App Store Connect record (bundle ro.vatra.home); the Mac App Store is a SEPARATE record (bundle ro.vatra.desktop) — the two bundle IDs differ, so they cannot be one multi-platform record.",
  listings,
};

if (arg("--json")) {
  process.stdout.write(JSON.stringify(payload, null, arg("--pretty") ? 2 : 0) + "\n");
} else {
  console.log("App Store Connect — submission payload check");
  console.log("-----------------------------------------------");
  for (const r of rows) console.log(r[0].padEnd(26) + r[1].padEnd(18) + r[2].padStart(14) + "  " + r[3]);
  console.log("-----------------------------------------------");
  for (const l of listings) {
    console.log(`${l.surface.padEnd(6)} ${l.locale.padEnd(6)} ${l.bundleId}  —  ${l.name} / ${l.subtitle}`);
    console.log(`         privacy : ${l.urls.privacyPolicyUrl}`);
    console.log(`         support : ${l.urls.supportUrl}`);
    console.log(`         market  : ${l.urls.marketingUrl ?? "(omitted)"}`);
  }
  console.log("-----------------------------------------------");
}

if (process.exitCode === 1) {
  console.error("\nRESULT: FAIL — fix the items above before submitting.");
} else if (!arg("--json")) {
  console.log(`RESULT: PASS — ${listings.length} listings valid for ${Object.keys(LIMITS).length} checked fields.`);
}
