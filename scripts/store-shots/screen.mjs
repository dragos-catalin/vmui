#!/usr/bin/env node
// screen.mjs — dependency-free recogniser for the watch app's ONBOARDING screen ("Join a home").
//
// A store-capture run can produce a pixel-correct screenshot that is nevertheless NOT app content:
// the watch had not been paired yet, so the capture of "the app" is really the onboarding / pairing
// screen. Size checks (check-committed.mjs) cannot see that difference — a 416×496 onboarding frame
// passes every size gate. This module adds the missing signal: a perceptual average-hash (aHash) of
// the frame, compared against fingerprints of KNOWN onboarding captures that live in a data file.
//
// Everything here is Node builtins only: node:zlib (inflateSync) + a hand-rolled PNG chunk reader
// and scanline unfilter. No image dependency, so it runs anywhere the capture run runs.
//
//   node scripts/store-shots/screen.mjs scripts/store-shots/fixtures/watch-onboarding-en.png
//   node scripts/store-shots/screen.mjs store/graphics/appstore
//   node scripts/store-shots/screen.mjs --write-references        # regenerate onboarding-references.json
//
// Exit 0 for every file it can read (a verdict of in-app is still a success); non-zero only when a
// file cannot be read/decoded, so a broken run is distinguishable from a clean "not onboarding".
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_TYPE_RGB = 2;
const COLOR_TYPE_RGBA = 6;

/** The reference table this module compares against by default. Path is resolved from this file. */
export const DEFAULT_REFERENCE = resolve(dirname(fileURLToPath(import.meta.url)), "onboarding-references.json");
/** Repo root, used by --write-references to resolve the committed sample paths. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Paeth predictor (PNG spec §9.4). */
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Read a PNG into raw RGBA. Supports only what a screenshot pipeline produces — non-interlaced,
 * 8-bit, colour type 2 (RGB) or 6 (RGBA) — and throws a diagnosable Error for anything else rather
 * than returning a silently wrong image.
 *
 * @param {string} path
 * @returns {{ width: number, height: number, rgba: Uint8ClampedArray }}
 */
export function readPng(path) {
  let buf;
  try {
    buf = readFileSync(path);
  } catch (err) {
    throw new Error(`${path}: cannot read file (${err.code || err.message})`);
  }
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${path}: not a PNG (bad signature)`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = -1;
  let colorType = -1;
  let interlace = -1;
  let sawIHDR = false;
  const idat = [];

  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) {
      throw new Error(`${path}: truncated "${type}" chunk (need ${len} bytes, have ${buf.length - dataStart})`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      if (len < 13) throw new Error(`${path}: IHDR too short (${len} bytes)`);
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
      sawIHDR = true;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    off = dataEnd + 4; // skip the chunk CRC
  }

  if (!sawIHDR) throw new Error(`${path}: no IHDR chunk found`);
  if (bitDepth !== 8) throw new Error(`${path}: unsupported bit depth ${bitDepth} (only 8-bit is supported)`);
  if (colorType !== COLOR_TYPE_RGB && colorType !== COLOR_TYPE_RGBA) {
    throw new Error(`${path}: unsupported colour type ${colorType} (only 2=RGB and 6=RGBA are supported)`);
  }
  if (interlace !== 0) throw new Error(`${path}: unsupported interlace method ${interlace} (only non-interlaced is supported)`);
  if (width <= 0 || height <= 0) throw new Error(`${path}: bad dimensions ${width}x${height}`);
  if (idat.length === 0) throw new Error(`${path}: no IDAT data`);

  const bpp = colorType === COLOR_TYPE_RGBA ? 4 : 3;
  const stride = width * bpp;
  const rowBytes = stride + 1; // one filter byte per scanline
  const expected = height * rowBytes;

  let raw;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch (err) {
    throw new Error(`${path}: IDAT does not inflate (${err.message})`);
  }
  if (raw.length < expected) {
    throw new Error(`${path}: IDAT decompressed to ${raw.length} bytes, expected ${expected} (truncated image)`);
  }

  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * rowBytes];
    const rowIn = raw.subarray(y * rowBytes + 1, y * rowBytes + 1 + stride);
    const rowOut = pixels.subarray(y * stride, (y + 1) * stride);
    const prior = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rowOut[x - bpp] : 0;
      const b = prior ? prior[x] : 0;
      const c = prior && x >= bpp ? prior[x - bpp] : 0;
      const v = rowIn[x];
      let out;
      switch (filter) {
        case 0: out = v; break;
        case 1: out = v + a; break;
        case 2: out = v + b; break;
        case 3: out = v + ((a + b) >> 1); break;
        case 4: out = v + paeth(a, b, c); break;
        default: throw new Error(`${path}: unknown filter type ${filter} on scanline ${y}`);
      }
      rowOut[x] = out & 0xff;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0, q = 0; i < width * height; i++, p += bpp, q += 4) {
    rgba[q] = pixels[p];
    rgba[q + 1] = pixels[p + 1];
    rgba[q + 2] = pixels[p + 2];
    rgba[q + 3] = bpp === 4 ? pixels[p + 3] : 0xff;
  }
  return { width, height, rgba };
}

/**
 * Average-hash (aHash) fingerprint: grayscale box-downscale to `side`×`side`, then one bit per cell
 * set when the cell is brighter than the mean. `side`=16 yields exactly 256 bits = 64 hex chars.
 *
 * @param {{ width: number, height: number, rgba: Uint8ClampedArray }} png
 * @param {number} [side]
 * @returns {string} hex string, side*side/4 chars long
 */
export function fingerprint(png, side = 16) {
  const { width, height, rgba } = png;
  if (!width || !height) throw new Error("fingerprint: image has no pixels");
  const sums = new Float64Array(side * side);
  const counts = new Float64Array(side * side);
  for (let y = 0; y < height; y++) {
    const cy = Math.min(side - 1, Math.floor((y * side) / height));
    for (let x = 0; x < width; x++) {
      const cx = Math.min(side - 1, Math.floor((x * side) / width));
      const i = (y * width + x) * 4;
      const gray = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      const cell = cy * side + cx;
      sums[cell] += gray;
      counts[cell] += 1;
    }
  }
  const values = new Float64Array(side * side);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    values[i] = counts[i] ? sums[i] / counts[i] : 0;
    total += values[i];
  }
  const mean = total / values.length;
  let hex = "";
  for (let i = 0; i < values.length; i += 4) {
    let nibble = 0;
    for (let b = 0; b < 4; b++) if (values[i + b] > mean) nibble |= 1 << (3 - b);
    hex += nibble.toString(16);
  }
  return hex;
}

/** Hamming distance in bits between two equal-length hex fingerprints. */
export function distance(a, b) {
  if (typeof a !== "string" || typeof b !== "string") throw new Error("distance: fingerprints must be hex strings");
  if (a.length !== b.length) throw new Error(`distance: fingerprint length mismatch (${a.length} vs ${b.length})`);
  let bits = 0;
  for (let i = 0; i < a.length; i++) {
    const x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    if (Number.isNaN(x)) throw new Error(`distance: non-hex character "${a[i]}" in fingerprint`);
    bits += (x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1);
  }
  return bits;
}

/** Load and sanity-check an onboarding reference table. */
export function loadReferences(path = DEFAULT_REFERENCE) {
  let table;
  try {
    table = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`reference table ${path}: cannot read/parse (${err.message})`);
  }
  if (!Array.isArray(table.references) || table.references.length === 0) {
    throw new Error(`reference table ${path}: "references" must be a non-empty array`);
  }
  if (typeof table.threshold !== "number") {
    throw new Error(`reference table ${path}: "threshold" must be a number`);
  }
  for (const ref of table.references) {
    if (typeof ref.fingerprint !== "string") throw new Error(`reference table ${path}: a reference has no "fingerprint"`);
  }
  return table;
}

/**
 * Classify a PNG against the onboarding reference fingerprints. Returns the verdict plus the
 * distance to the nearest reference so a caller can log a near-miss instead of a bare boolean.
 *
 * @param {string} path
 * @param {{ reference?: string, side?: number }} [options]
 * @returns {{ onboarding: boolean, distance: number, nearest: string, fingerprint: string, threshold: number }}
 */
export function looksLikeOnboarding(path, options = {}) {
  const table = loadReferences(options.reference ?? DEFAULT_REFERENCE);
  const side = options.side ?? table.side ?? 16;
  const fp = fingerprint(readPng(path), side);
  let best = null;
  for (const ref of table.references) {
    const d = distance(fp, ref.fingerprint);
    if (!best || d < best.distance) best = { name: ref.name, distance: d };
  }
  return {
    onboarding: best.distance <= table.threshold,
    distance: best.distance,
    nearest: best.name,
    fingerprint: fp,
    threshold: table.threshold,
  };
}

/** Enumerate the PNG files at a path (the file itself, or every *.png directly inside a directory). */
export function listTargets(path) {
  const stat = statSync(path); // throws for a missing path — caller decides what that means
  if (stat.isDirectory()) {
    return readdirSync(path)
      .filter((name) => name.toLowerCase().endsWith(".png"))
      .sort()
      .map((name) => join(path, name));
  }
  return [path];
}

// ---------------------------------------------------------------------------
// Reference generation — the JSON is produced BY the algorithm, so the stored
// numbers can never drift from fingerprint()/distance().
// ---------------------------------------------------------------------------

/** Committed onboarding samples (positive class) and in-app screens (negative control class). */
export const REFERENCE_SOURCES = {
  onboarding: [
    // COMMITTED fixtures, not scratch: CI checks out the repo without `.copilot-tmp` (it is gitignored),
    // and a suite that reads its positive sample from there fails on every clean checkout — measured
    // 2026-12-14: store-checks run 49318203390 failed the self-test with
    // `/home/runner/work/vmui/vmui/.copilot-tmp/watch-onboarding-sample.png: cannot read file (ENOENT)`,
    // and GitHub then SKIPPED every later gate in the job, including the three this module feeds.
    { name: "watch-onboarding-en", file: "scripts/store-shots/fixtures/watch-onboarding-en.png" },
    { name: "watch-onboarding-ro", file: "scripts/store-shots/fixtures/watch-onboarding-ro.png" },
  ],
  inApp: [
    { name: "iphone-6.9-en", file: "store/graphics/appstore/iphone-6.9-en.png" },
    { name: "iphone-6.9-ro", file: "store/graphics/appstore/iphone-6.9-ro.png" },
    { name: "ipad-13-en", file: "store/graphics/appstore/ipad-13-en.png" },
    { name: "ipad-13-ro", file: "store/graphics/appstore/ipad-13-ro.png" },
  ],
  side: 16,
};

/**
 * Build the reference table from the committed captures. The threshold is DERIVED, not chosen:
 * it sits between the worst positive nearest-neighbour distance (the two onboarding samples must
 * recognise each other) and the best negative distance (no in-app screen may reach any onboarding
 * fingerprint). If that gap does not exist the samples are not separable and we refuse to write.
 */
export function buildReferences(root = REPO_ROOT) {
  const side = REFERENCE_SOURCES.side;
  const positives = REFERENCE_SOURCES.onboarding.map((s) => ({
    ...s,
    fingerprint: fingerprint(readPng(join(root, s.file)), side),
  }));
  const negatives = REFERENCE_SOURCES.inApp.map((s) => ({
    ...s,
    fingerprint: fingerprint(readPng(join(root, s.file)), side),
  }));

  let posMax = 0;
  for (const a of positives) {
    let nearest = Infinity;
    for (const b of positives) if (b !== a) nearest = Math.min(nearest, distance(a.fingerprint, b.fingerprint));
    posMax = Math.max(posMax, nearest === Infinity ? 0 : nearest);
  }
  let negMin = Infinity;
  for (const n of negatives) {
    for (const p of positives) negMin = Math.min(negMin, distance(n.fingerprint, p.fingerprint));
  }
  if (!(posMax < negMin)) {
    throw new Error(`references are not separable: worst positive distance ${posMax} >= best negative distance ${negMin}`);
  }
  const threshold = Math.floor((posMax + negMin) / 2);
  return {
    _note: "Generated by `node scripts/store-shots/screen.mjs --write-references`. Do not edit by hand.",
    side,
    threshold,
    thresholdBasis: { worstPositiveDistance: posMax, bestNegativeDistance: negMin },
    references: positives.map((p) => ({ name: p.name, file: p.file, fingerprint: p.fingerprint })),
    negativeControl: negatives.map((n) => ({ name: n.name, file: n.file, fingerprint: n.fingerprint })),
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `store-shots · screen — recognise the watch onboarding ("Join a home") screen

usage:
  node scripts/store-shots/screen.mjs <png|dir>
  node scripts/store-shots/screen.mjs <png|dir> --check   # exit 1 if any file is an onboarding screen
  node scripts/store-shots/screen.mjs --write-references

Prints one line per PNG: name, size, fingerprint, nearest onboarding reference, Hamming
distance and the verdict (onboarding | in-app). Exit 0 for every readable file; non-zero
only when a file cannot be read or decoded — unless --check is given, which is the CI form:
the run then fails on an onboarding verdict too, so a capture that silently fell back to
"Join a home" cannot pass as an in-app shot.`;

function run(argv) {
  if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) {
    console.log(HELP);
    return 0;
  }
  if (argv.includes("--write-references")) {
    const table = buildReferences();
    writeFileSync(DEFAULT_REFERENCE, JSON.stringify(table, null, 2) + "\n");
    console.log(`wrote ${DEFAULT_REFERENCE}`);
    console.log(`  references ${table.references.length} · threshold ${table.threshold} ` +
      `(worst positive ${table.thresholdBasis.worstPositiveDistance}, best negative ${table.thresholdBasis.bestNegativeDistance})`);
    return 0;
  }

  const target = argv.find((a) => !a.startsWith("-"));
  const strict = argv.includes("--check");
  if (!target) {
    console.error(`no path given\n\n${HELP}`);
    return 2;
  }

  let files;
  try {
    files = listTargets(target);
  } catch (err) {
    console.error(`${target}: ${err.message}`);
    return 1;
  }
  const table = loadReferences();
  let failed = 0;
  let onboarding = 0;
  for (const file of files) {
    try {
      const png = readPng(file);
      const fp = fingerprint(png, table.side ?? 16);
      let best = null;
      for (const ref of table.references) {
        const d = distance(fp, ref.fingerprint);
        if (!best || d < best.distance) best = { name: ref.name, distance: d };
      }
      const verdict = best.distance <= table.threshold ? "onboarding" : "in-app";
      console.log(`${file}\t${png.width}x${png.height}\t${fp}\tnearest=${best.name}\tdistance=${best.distance}\t${verdict}`);
      if (verdict === "onboarding") {
        onboarding += 1;
        if (strict) {
          console.error(`${file}: an onboarding screen is not a store screenshot (nearest=${best.name} distance=${best.distance} <= ${table.threshold})`);
        }
      }
    } catch (err) {
      failed += 1;
      console.error(`${file}: ${err.message}`);
    }
  }
  if (strict && onboarding > 0) {
    console.error(`${onboarding} of ${files.length} file(s) are onboarding screens`);
    return 1;
  }
  return failed > 0 ? 1 : 0;
}

// Only run the CLI when invoked directly, so the module stays importable by tests.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = run(process.argv.slice(2));
}
