#!/usr/bin/env node
// Validate a produced store-screenshot set against each store's size/format/count requirements
// (scripts/store-shots/stores.mjs). Exits non-zero on any gap so CI / an operator can gate on it.
//
//   node scripts/store-shots/check.mjs --dir store-shots-out
//   node scripts/store-shots/check.mjs --dir store-shots-out --store play-phone     # one store
//   node scripts/store-shots/check.mjs --dir store-shots-out --surface web          # only web
//   node scripts/store-shots/check.mjs --dir store-shots-out --json                 # machine output
//
// PNG dimensions are read from the IHDR header (no dependency); JPEG is accepted where the
// store allows it and its dimensions are read from the SOF marker. A store whose `minCount` is
// 0 is INFO when absent (optional target); otherwise a missing directory is a GAP.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STORES, storeNames } from "./stores.mjs";

const HELP = `store-shots · check — validate a produced set against store requirements

usage:
  node scripts/store-shots/check.mjs --dir <target> [--store <name>] [--surface <kind>] [--json]

options:
  --dir <target>     directory the captures were written into
  --store <name>     only this store (default: every store in stores.mjs)
  --surface <kind>   only stores captured on this surface: web|emulator|simulator|asset
  --json             emit a JSON report instead of text
  --help             this text

exit: 0 all in-scope stores satisfied · 1 at least one gap · 2 bad usage`;

function parse(argv) {
  const o = { dir: null, stores: [], surfaces: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const next = () => argv[++i];
    switch (argv[i]) {
      case "--dir": o.dir = next(); break;
      case "--store": o.stores.push(next()); break;
      case "--surface": o.surfaces.push(next()); break;
      case "--json": o.json = true; break;
      case "--help": case "-h": o.help = true; break;
      default: throw new Error(`unknown option "${argv[i]}" (see --help)`);
    }
  }
  return o;
}

/** Read {width,height} from a PNG (IHDR at byte 16/20) or JPEG (first SOF marker). */
export function imageSize(buf, file) {
  if (buf.length >= 24 && buf.toString("hex", 0, 8) === "89504e470d0a1a0a") {
    return { format: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { format: "jpg", height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
      }
      off += 2 + len;
    }
    return { format: "jpg", width: 0, height: 0 };
  }
  throw new Error(`${file}: not a PNG or JPEG`);
}

/** Every pixel size the store takes for this slot: the reference canvas plus the alternatives. */
export function acceptedSizes(spec) {
  return [spec.canvas, ...(spec.accepts ?? [])];
}

function checkStore(key, root) {
  const spec = STORES[key];
  const dir = join(root, spec.dir);
  const gaps = [];
  const want = spec.canvas;
  // A store may take more than one pixel size for the same slot (`accepts`); compare in pixels only,
  // because the format check above already ran.
  const accepted = acceptedSizes(spec);
  const sizeList = accepted.map((s) => `${s.width}×${s.height}`).join(" or ");
  let files = [];
  try {
    if (!statSync(dir).isDirectory()) throw new Error("not a directory");
    // Captures live under <dir>/<locale>/... — walk the tree so any locale/theme layout counts.
    const walk = (d) =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isFile() && /\.(png|jpg|jpeg)$/i.test(e.name)
          ? [join(d, e.name)]
          : e.isDirectory()
            ? walk(join(d, e.name))
            : [],
      );
    files = walk(dir);
  } catch {
    const optional = spec.minCount === 0;
    return {
      key,
      store: spec.store,
      dir: spec.dir,
      count: 0,
      status: optional ? "info" : "gap",
      message: optional
        ? `absent (optional target; ${spec.note})`
        : `missing — ${spec.surface} surface (${spec.note})`,
      gaps: optional ? [] : [`no directory ${spec.dir}/`],
    };
  }

  for (const f of files) {
    let size;
    try {
      size = imageSize(readFileSync(f), f);
    } catch (e) {
      gaps.push(e.message);
      continue;
    }
    const okFormat = spec.format === "jpg" ? size.format === "jpg" : size.format === "png";
    if (!okFormat) gaps.push(`${f}: ${size.format.toUpperCase()}, store wants ${spec.format.toUpperCase()}`);
    if (!accepted.some((s) => s.width === size.width && s.height === size.height)) {
      gaps.push(`${f}: ${size.width}×${size.height}, expected ${sizeList}`);
    }
  }
  if (files.length < spec.minCount) gaps.push(`only ${files.length} image(s), need ≥ ${spec.minCount}`);
  if (files.length > spec.maxCount) gaps.push(`${files.length} images, store allows ≤ ${spec.maxCount}`);

  return {
    key,
    store: spec.store,
    dir: spec.dir,
    count: files.length,
    status: gaps.length ? "gap" : "ok",
    message: gaps.length ? gaps.join("; ") : `${files.length} × ${sizeList} ${spec.format.toUpperCase()}`,
    gaps,
  };
}

function main(argv) {
  let o;
  try {
    o = parse(argv);
  } catch (e) {
    console.error(`store-shots/check: ${e.message}`);
    return 2;
  }
  if (o.help || !o.dir) {
    console.log(HELP);
    return o.help ? 0 : 2;
  }
  for (const k of o.stores) {
    if (!STORES[k]) {
      console.error(`store-shots/check: unknown store "${k}" — one of: ${storeNames().join(", ")}`);
      return 2;
    }
  }
  const root = resolve(o.dir);
  const keys = storeNames().filter((k) => {
    if (o.stores.length && !o.stores.includes(k)) return false;
    if (o.surfaces.length && !o.surfaces.includes(STORES[k].surface)) return false;
    return true;
  });

  const results = keys.map((k) => checkStore(k, root));
  const gaps = results.filter((r) => r.status === "gap");
  const missingSurface = gaps.filter((r) => STORES[r.key].surface !== "web" && r.gaps.some((g) => g.startsWith("no directory")));

  if (o.json) {
    console.log(JSON.stringify({ dir: root, gaps: gaps.length, results }, null, 2));
  } else {
    for (const r of results) {
      const mark = r.status === "ok" ? "ok  " : r.status === "info" ? "info" : "GAP ";
      console.log(`  ${mark} ${r.key.padEnd(22)} ${r.message}`);
    }
    console.log(`store-shots/check: ${results.length - gaps.length}/${results.length} satisfied, ${gaps.length} gap(s)`);
    if (missingSurface.length) {
      console.log(`  note: ${missingSurface.map((r) => r.key).join(", ")} need an emulator/simulator the devcloud pool does not yet have (DC-052 / vmui-mac).`);
    }
  }
  return gaps.length ? 1 : 0;
}

// Only run when executed, never when imported (check-committed.mjs reuses imageSize/acceptedSizes).
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`store-shots/check: ${e.message}`);
    process.exit(1);
  }
}
