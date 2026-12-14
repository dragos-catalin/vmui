#!/usr/bin/env node
// store-shots/order — the App Store screenshot SET ORDER and its captions, as a manifest of INTENT.
//
// App Store Connect has NO per-screenshot caption field for iOS screenshots. What a shopper sees is
// the ORDER of the files in a set, and any text must already be baked into the PNG. So this module
// and its manifest (store/graphics/appstore/shots.json) record intent, not an API payload: the order
// the files go in, and the caption a future overlay step (or a human in a design tool) would draw on
// each image. The App Store API never receives the caption text.
//
// The manifest lists exactly the committed files that scripts/store-shots/check-committed.mjs maps to
// catalogue slots (store/graphics/appstore/<prefix>-<locale>.png) — the same names, no renames — so
// the two tools describe one set.
//
//   node scripts/store-shots/order.mjs             # print the plan (slot · locale · file · size · caption)
//   node scripts/store-shots/order.mjs --check     # run validate(); exit 1 on the first failure
//
// exit: 0 ok · 1 a validation failure · 2 bad usage
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { imageSize } from "./check.mjs";

/** Repo root, resolved from this file so the CLI works from any cwd. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** A 1320x2868 phone shot: this much text stays readable once drawn on the image. */
export const CAPTION_MAX = 60;
/** The listing languages Vatra ships (store/listing/apple-appstore.<locale>.json). */
export const LOCALES = ["en", "ro"];

const HELP = `store-shots · order — the App Store screenshot order + caption manifest

usage:
  node scripts/store-shots/order.mjs [--check] [--json] [--root <dir>]

options:
  --check      validate() the manifest; exit 1 on the first failure
  --json       with --check, print nothing extra; without it, same as text (reserved)
  --root <dir> repo root holding store/graphics/appstore + store/listing (default: this repo)
  --help       this text

the plan prints, per slot and locale: the ordered file, its pixel size (or "missing"), and the
caption (with its length), exactly as an overlay step would draw them.`;

/** Resolve the four paths the module works with under a repo root. */
function paths(root) {
  return {
    root,
    manifest: join(root, "store", "graphics", "appstore", "shots.json"),
    shotsDir: join(root, "store", "graphics", "appstore"),
    listingDir: join(root, "store", "listing"),
  };
}

/** A path relative to the repo root, with forward slashes, for messages. */
function rel(root, full) {
  return relative(root, full).replaceAll("\\", "/");
}

function isFile(f) {
  try {
    return statSync(f).isFile();
  } catch {
    return false;
  }
}

/** Parse the manifest; throw a message naming the file and field when it is missing or malformed. */
export function loadOrder({ root = REPO_ROOT } = {}) {
  const { manifest } = paths(root);
  let raw;
  try {
    raw = readFileSync(manifest, "utf8");
  } catch (e) {
    throw new Error(`${rel(root, manifest)}: cannot read the order manifest (${e.code || e.message})`);
  }
  let json;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    throw new Error(`${rel(root, manifest)}: invalid JSON (${e.message})`);
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw new Error(`${rel(root, manifest)}: the manifest must be a JSON object`);
  }
  if (!json.slots || typeof json.slots !== "object" || Array.isArray(json.slots)) {
    throw new Error(`${rel(root, manifest)}: field "slots" is missing or not an object`);
  }
  return json;
}

/**
 * The ordered plan for one catalogue slot in one locale: `{ file, caption, why }[]`, caption being
 * the string for THAT locale. Throws when the slot or the locale has no order.
 *
 * @param {string} slot   a catalogue key, e.g. "appstore-iphone-69"
 * @param {string} locale "en" | "ro"
 */
export function orderedPlan(slot, locale, { root = REPO_ROOT } = {}) {
  const order = loadOrder({ root });
  const s = order.slots[slot];
  if (!s) {
    throw new Error(`${rel(root, paths(root).manifest)}: no slot "${slot}" (have: ${Object.keys(order.slots).join(", ")})`);
  }
  const list = s.locales?.[locale];
  if (!Array.isArray(list)) {
    throw new Error(`${rel(root, paths(root).manifest)}: slot "${slot}" field "locales.${locale}" has no order`);
  }
  return list.map((e) => ({ file: e.file, caption: e.caption?.[locale], why: e.why }));
}

/** The caption strings for one slot + locale, in order — one per committed file. */
export function captions(slot, locale, opts) {
  return orderedPlan(slot, locale, opts).map((e) => e.caption);
}

/** Locales that have a store/listing/apple-appstore.<locale>.json (the languages the listing ships). */
function listingLocales(listingDir) {
  let files;
  try {
    files = readdirSync(listingDir);
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    const m = /^apple-appstore\.([^.]+)\.json$/.exec(f);
    if (m) out.push(m[1]);
  }
  return out;
}

/** The committed App Store PNGs in the shots directory (files an operator uploads verbatim). */
function committedPngs(shotsDir) {
  try {
    if (!statSync(shotsDir).isDirectory()) return [];
    return readdirSync(shotsDir)
      .filter((n) => /\.png$/i.test(n))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Validate the manifest against the files on disk and the listing locales. Collects every problem and
 * THROWS an Error whose message is the FIRST one — each message names the exact file and field — so
 * `--check` can exit 1 with the first failure. The full list is on `error.errors`.
 *
 * Rules:
 *  1. a listed file does not exist on disk;
 *  2. a committed App Store PNG is not listed by any slot;
 *  3. a caption is missing in either locale (en/ro);
 *  4. a caption is longer than CAPTION_MAX characters;
 *  5. two entries in one slot+locale share a file;
 *  6. a slot/locale present in store/listing/apple-appstore.<l>.json has no order.
 *
 * @returns {{ slots: string[], files: string[] }} on success
 */
export function validate({ root = REPO_ROOT } = {}) {
  const p = paths(root);
  const manifestRel = rel(root, p.manifest);
  const order = loadOrder({ root });
  const slots = order.slots;
  const slotIds = Object.keys(slots);
  const listing = listingLocales(p.listingDir);
  const committed = committedPngs(p.shotsDir);

  const errors = [];
  const listed = new Set();

  for (const slotId of slotIds) {
    const slot = slots[slotId];
    const locales = slot?.locales;
    if (!locales || typeof locales !== "object" || Array.isArray(locales)) {
      errors.push(`${manifestRel}: slot "${slotId}" field "locales" is missing or not an object`);
      continue;
    }
    // rule 6 — a listing language must have an order in every slot.
    for (const loc of listing) {
      if (!Array.isArray(locales[loc]) || locales[loc].length === 0) {
        errors.push(
          `${manifestRel}: slot "${slotId}" field "locales.${loc}" has no order — store/listing/apple-appstore.${loc}.json exists`,
        );
      }
    }
    for (const [locale, list] of Object.entries(locales)) {
      if (!Array.isArray(list)) {
        errors.push(`${manifestRel}: slot "${slotId}" field "locales.${locale}" is not a list`);
        continue;
      }
      const seen = new Map();
      list.forEach((entry, i) => {
        const where = `slot "${slotId}" locale "${locale}" entry ${i}`;
        const file = entry?.file;
        // rule 1 — the listed file exists on disk.
        if (typeof file !== "string" || file.length === 0) {
          errors.push(`${manifestRel}: ${where} field "file" is missing`);
        } else {
          listed.add(file);
          if (!isFile(join(p.shotsDir, file))) {
            errors.push(`${manifestRel}: ${where} field "file" — "${file}" does not exist on disk (${rel(root, join(p.shotsDir, file))})`);
          }
          // rule 5 — no two entries in this slot+locale share a file.
          if (seen.has(file)) {
            errors.push(`${manifestRel}: ${where} field "file" — "${file}" is listed twice in ${slotId}/${locale} (first at entry ${seen.get(file)})`);
          } else {
            seen.set(file, i);
          }
        }
        // rules 3 & 4 — a caption, present in both locales, within CAPTION_MAX.
        for (const loc of LOCALES) {
          const cap = entry?.caption?.[loc];
          const named = `file "${typeof file === "string" ? file : "?"}" field "caption.${loc}"`;
          if (typeof cap !== "string" || cap.trim() === "") {
            errors.push(`${manifestRel}: ${where} ${named} is missing`);
          } else if (cap.length > CAPTION_MAX) {
            errors.push(`${manifestRel}: ${where} ${named} is ${cap.length} chars (max ${CAPTION_MAX}): "${cap}"`);
          }
        }
      });
    }
  }

  // rule 2 — every committed App Store PNG is listed by some slot+locale.
  for (const f of committed) {
    if (!listed.has(f)) {
      errors.push(`${rel(root, p.shotsDir)}: committed App Store PNG "${f}" is not listed by any slot (field "file")`);
    }
  }

  if (errors.length) {
    const e = new Error(errors[0] + (errors.length > 1 ? ` (and ${errors.length - 1} more)` : ""));
    e.errors = errors;
    throw e;
  }
  return { slots: slotIds, files: [...listed].sort() };
}

function parse(argv) {
  const o = { check: false, json: false, root: REPO_ROOT };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--check":
        o.check = true;
        break;
      case "--json":
        o.json = true;
        break;
      case "--root":
        o.root = resolve(argv[++i]);
        break;
      case "--help":
      case "-h":
        o.help = true;
        break;
      default:
        throw new Error(`unknown option "${argv[i]}" (see --help)`);
    }
  }
  return o;
}

/** The plan text: per slot and locale, the ordered file, its pixel size (or "missing") and caption. */
function printPlan(root) {
  const order = loadOrder({ root });
  const { shotsDir } = paths(root);
  for (const slotId of Object.keys(order.slots)) {
    for (const [locale, list] of Object.entries(order.slots[slotId].locales ?? {})) {
      console.log(`\n${slotId} · ${locale}`);
      list.forEach((entry, i) => {
        let size = "missing";
        const full = join(shotsDir, entry.file);
        try {
          const s = imageSize(readFileSync(full), full);
          size = `${s.width}×${s.height}`;
        } catch {
          size = "missing";
        }
        const cap = entry.caption?.[locale] ?? "";
        console.log(`  ${i + 1}. ${entry.file.padEnd(20)} ${size.padEnd(11)} ${cap.length}ch`);
        console.log(`     ${cap}`);
      });
    }
  }
}

function main(argv) {
  let o;
  try {
    o = parse(argv);
  } catch (e) {
    console.error(`store-shots/order: ${e.message}`);
    return 2;
  }
  if (o.help) {
    console.log(HELP);
    return 0;
  }
  if (o.check) {
    try {
      const { slots, files } = validate({ root: o.root });
      console.log(`store-shots/order: ok — ${slots.length} slot(s), ${files.length} shot(s) ordered and captioned`);
      return 0;
    } catch (e) {
      console.error(`store-shots/order: ${e.message}`);
      return 1;
    }
  }
  printPlan(o.root);
  return 0;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`store-shots/order: ${e.message}`);
    process.exit(1);
  }
}
