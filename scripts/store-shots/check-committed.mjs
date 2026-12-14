#!/usr/bin/env node
// Validate the App Store screenshots COMMITTED to this repo (store/graphics/appstore/) against the
// pixel sizes the App Store actually accepts (scripts/store-shots/stores.mjs). Those PNGs are the
// files an operator uploads verbatim, so a wrong size is a silent App Store Connect rejection —
// this turns it into a CI failure instead. The set is produced by apps/ios/scripts/screenshots.sh
// on a GitHub macOS runner (.github/workflows/apple-screenshots.yml), never by hand.
//
//   node scripts/store-shots/check-committed.mjs                    # the whole committed set
//   node scripts/store-shots/check-committed.mjs --dir store/graphics/appstore --json
//
// exit: 0 every required slot is present at an accepted size · 1 a gap · 2 bad usage
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { imageSize, acceptedSizes } from "./check.mjs";
import { STORES } from "./stores.mjs";

const HELP = `store-shots · check-committed — the committed App Store shots are at store-legal sizes

usage:
  node scripts/store-shots/check-committed.mjs [--dir <dir>] [--json] [--help]

options:
  --dir <dir>   directory holding <slot>-<locale>.png (default: store/graphics/appstore)
  --json        emit a JSON report instead of text
  --help        this text

exit: 0 all required slots present and accepted · 1 a gap · 2 bad usage`;

// A slot maps a committed filename prefix to a catalogue entry. `required` is what makes a missing
// slot fail: it flips to true only once the capture really exists in the repo, so the gate never
// asks for a file nothing produces yet.
export const SLOTS = [
  { key: "appstore-iphone-69", prefix: "iphone-6.9", locales: ["en", "ro"], required: true },
  { key: "appstore-ipad-129", prefix: "ipad-13", locales: ["en", "ro"], required: true },
  { key: "appstore-watch", prefix: "watch", locales: ["en", "ro"], required: true },
];

const sizeText = (sizes) => sizes.map((s) => `${s.width}×${s.height}`).join(" or ");

/** One row per declared slot × locale, plus `note` rows for files no slot claims. */
export function checkCommitted(dir) {
  let files = [];
  try {
    if (!statSync(dir).isDirectory()) throw new Error("not a directory");
    files = readdirSync(dir).filter((n) => /\.png$/i.test(n));
  } catch {
    return {
      rows: SLOTS.flatMap((s) =>
        s.locales.map((loc) => ({ slot: s.key, file: `${s.prefix}-${loc}.png`, status: s.required ? "gap" : "info", message: `missing — no directory ${dir}` })),
      ),
      notes: [],
    };
  }

  const claims = new Set();
  const rows = [];
  for (const slot of SLOTS) {
    const spec = STORES[slot.key];
    if (!spec) throw new Error(`unknown catalogue slot "${slot.key}"`);
    const sizes = acceptedSizes(spec);
    for (const locale of slot.locales) {
      const name = `${slot.prefix}-${locale}.png`;
      claims.add(name);
      const full = join(dir, name);
      if (!files.includes(name)) {
        rows.push({
          slot: slot.key,
          file: name,
          status: slot.required ? "gap" : "info",
          message: `missing — ${sizeText(sizes)} ${spec.format.toUpperCase()} expected`,
        });
        continue;
      }
      let size;
      try {
        size = imageSize(readFileSync(full), full);
      } catch (e) {
        rows.push({ slot: slot.key, file: name, status: "gap", message: e.message });
        continue;
      }
      const okFormat = spec.format === "jpg" ? size.format === "jpg" : size.format === "png";
      const okSize = sizes.some((s) => s.width === size.width && s.height === size.height);
      rows.push({
        slot: slot.key,
        file: name,
        status: okFormat && okSize ? "ok" : "gap",
        message: okFormat && okSize ? `${size.width}×${size.height} ${size.format.toUpperCase()}` : `${size.width}×${size.height} ${size.format.toUpperCase()}, expected ${sizeText(sizes)}`,
      });
    }
  }

  // A PNG nothing claims is reported, never failed: it may be a graphic for another store that
  // happens to live here, and guessing would be worse than saying it out loud.
  const notes = files.filter((n) => !claims.has(n)).map((n) => `${n} is not claimed by any slot in check-committed.mjs — nothing validates its size`);
  return { rows, notes };
}

function parse(argv) {
  const o = { dir: "store/graphics/appstore", json: false };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--dir":
        o.dir = argv[++i];
        break;
      case "--json":
        o.json = true;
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

function main(argv) {
  let o;
  try {
    o = parse(argv);
  } catch (e) {
    console.error(`store-shots/check-committed: ${e.message}`);
    return 2;
  }
  if (o.help || !o.dir) {
    console.log(HELP);
    return o.help ? 0 : 2;
  }
  const dir = resolve(o.dir);
  const { rows, notes } = checkCommitted(dir);
  const gaps = rows.filter((r) => r.status === "gap");
  if (o.json) {
    console.log(JSON.stringify({ dir, gaps: gaps.length, rows, notes }, null, 2));
  } else {
    for (const r of rows) {
      const mark = r.status === "ok" ? "ok  " : r.status === "info" ? "info" : "GAP ";
      console.log(`  ${mark} ${r.file.padEnd(22)} ${r.message}`);
    }
    for (const n of notes) console.log(`  note ${n}`);
    console.log(`store-shots/check-committed: ${rows.length - gaps.length}/${rows.length} satisfied, ${gaps.length} gap(s)`);
  }
  return gaps.length ? 1 : 0;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`store-shots/check-committed: ${e.message}`);
    process.exit(1);
  }
}
