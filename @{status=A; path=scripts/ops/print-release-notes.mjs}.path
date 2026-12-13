#!/usr/bin/env node
// Prints the Google Play release notes ("What's new") for Vatra and their
// character counts. Play's limit is 500 characters per locale; this exits
// non-zero if either file exceeds it, so it can gate a release.
//
// The notes MUST be plain text. The Play Console REJECTS the XML tag form
// (e.g. "<en-US>…</en-US>" fails with "Line 1: tag not closed for en-US>"),
// so these files contain no XML, no angle brackets and no markdown.
//
// Source files: apps/android/store/release-notes.<locale>.txt
// (referenced from apps/android/store/play.json `releaseNotes`).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const LIMIT = 500;
const here = dirname(fileURLToPath(import.meta.url));
const storeDir = join(here, "..", "..", "apps", "android", "store");

const locales = [
  { tag: "en-US", file: "release-notes.en.txt" },
  { tag: "ro-RO", file: "release-notes.ro.txt" },
];

let failed = false;
for (const { tag, file } of locales) {
  const text = readFileSync(join(storeDir, file), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/\n+$/, "");
  const count = [...text].length;
  const over = count > LIMIT;
  if (over) failed = true;
  console.log(
    `--- ${tag} (${file}) — ${count}/${LIMIT} characters${over ? "  *** OVER LIMIT ***" : ""} ---`,
  );
  console.log(text);
  console.log("");
}

if (failed) {
  console.error(`FAIL: one or more locales exceed the ${LIMIT}-character Play limit.`);
  process.exit(1);
}
console.log(`OK: both locales are within the ${LIMIT}-character Play limit.`);
