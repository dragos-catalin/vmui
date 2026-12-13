#!/usr/bin/env node
// Asserts every store listing in store/listing/ parses and respects the copy limits
// of its store. Exits non-zero if any file is missing, unparseable or over a limit.
//
//   node store/scripts/check-limits.mjs
//
// Limits mirror the fleet tooling (E:\gh\codai scripts/ops): Apple asc-listing.mjs
// LIMITS {name:30, subtitle:30, promotionalText:170, keywords:100, description:4000}
// and Play {title:30, shortDescription:80, fullDescription:4000}; MS ~200/10000.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const listingDir = join(here, "..", "listing");

// "length" assertions apply to a string field. "items"/"item" apply to an array.
const SCHEMAS = {
  "microsoft-store": {
    store: "Microsoft Store",
    checks: [
      { field: "productName", max: 100 },
      { field: "shortDescription", max: 200 },
      { field: "description", max: 10000 },
      { field: "whatNew", max: 1500 },
      { field: "keywords", arrayMax: 7, itemMax: 30 },
    ],
  },
  "google-play": {
    store: "Google Play",
    checks: [
      { field: "title", max: 30 },
      { field: "shortDescription", max: 80 },
      { field: "fullDescription", max: 4000 },
    ],
  },
  "apple-appstore": {
    store: "App Store (iOS)",
    checks: [
      { field: "name", max: 30 },
      { field: "subtitle", max: 30 },
      { field: "promotionalText", max: 170 },
      { field: "description", max: 4000 },
      { field: "keywords", max: 100 },
    ],
  },
  "apple-macos": {
    store: "Mac App Store",
    checks: [
      { field: "name", max: 30 },
      { field: "subtitle", max: 30 },
      { field: "promotionalText", max: 170 },
      { field: "description", max: 4000 },
      { field: "keywords", max: 100 },
    ],
  },
};

const LOCALES = ["en", "ro"];

let failures = 0;
let checked = 0;
const rows = [];

function schemaFor(file) {
  // file looks like "<base>.<locale>.json"
  const base = file.replace(/\.[a-z]{2}\.json$/, "");
  return SCHEMAS[base];
}

for (const file of existsSync(listingDir) ? readdirSync(listingDir) : []) {
  if (!file.endsWith(".json")) continue;
  const schema = schemaFor(file);
  if (!schema) {
    console.error(`✗ ${file}: no schema known for this listing file`);
    failures++;
    continue;
  }
  const path = join(listingDir, file);
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    console.error(`✗ ${file}: JSON parse error — ${e.message}`);
    failures++;
    continue;
  }
  checked++;
  for (const c of schema.checks) {
    const value = data[c.field];
    if (value === undefined || value === null) {
      console.error(`✗ ${file}: missing field "${c.field}"`);
      failures++;
      continue;
    }
    if (c.arrayMax !== undefined) {
      if (!Array.isArray(value)) {
        console.error(`✗ ${file}: "${c.field}" should be an array`);
        failures++;
        continue;
      }
      if (value.length > c.arrayMax) {
        console.error(`✗ ${file}: "${c.field}" has ${value.length} items (max ${c.arrayMax})`);
        failures++;
      }
      for (const [i, item] of value.entries()) {
        if (typeof item !== "string") {
          console.error(`✗ ${file}: "${c.field}[${i}]" is not a string`);
          failures++;
        } else if (item.length > c.itemMax) {
          console.error(`✗ ${file}: "${c.field}[${i}]" is ${item.length} chars (max ${c.itemMax})`);
          failures++;
        }
      }
      rows.push(`${file.padEnd(28)} ${c.field.padEnd(18)} ${String(value.length).padStart(5)}/${c.arrayMax} items`);
      continue;
    }
    if (typeof value !== "string") {
      console.error(`✗ ${file}: "${c.field}" is not a string`);
      failures++;
      continue;
    }
    const len = value.length;
    const ok = len <= c.max;
    if (!ok) {
      console.error(`✗ ${file}: "${c.field}" is ${len} chars (max ${c.max})`);
      failures++;
    }
    rows.push(`${file.padEnd(28)} ${c.field.padEnd(18)} ${String(len).padStart(5)}/${c.max} ${ok ? "ok" : "OVER"}`);
  }
}

// Coverage: every (base, locale) combination must exist.
for (const base of Object.keys(SCHEMAS)) {
  for (const loc of LOCALES) {
    const p = join(listingDir, `${base}.${loc}.json`);
    if (!existsSync(p)) {
      console.error(`✗ missing file: ${base}.${loc}.json`);
      failures++;
    }
  }
}

console.log("store listing limits — check");
console.log("-----------------------------------------------");
for (const r of rows) console.log(r);
console.log("-----------------------------------------------");
console.log(`files checked: ${checked} · failures: ${failures}`);

if (failures > 0) {
  console.error(`\nRESULT: FAIL (${failures} problem${failures === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log("\nRESULT: PASS — every listing parses and is within the store limits.");
