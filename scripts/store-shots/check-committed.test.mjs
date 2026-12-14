// Unit tests for the committed-screenshot gate. Each case builds a throwaway directory with real
// PNG headers, so the assertion is on the same bytes the gate reads in CI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkCommitted, SLOTS } from "./check-committed.mjs";

/** Minimal PNG: the gate reads the IHDR only, so the signature plus dimensions is enough. */
function png(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a", "hex").copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

// The sizes the iOS capture really produces, one per slot: 6.9" 1320×2868, 13" 2064×2752,
// watch 416×496. Every one of them is an ALTERNATIVE to the catalogue's reference canvas, which is
// exactly why the gate has to accept more than one size per slot.
const GOOD = { "iphone-6.9": [1320, 2868], "ipad-13": [2064, 2752], watch: [416, 496] };

function withDir(files, fn) {
  const dir = join(tmpdir(), `vatra-committed-shots-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [name, spec] of files) {
      if (spec === null) continue;
      writeFileSync(join(dir, name), png(spec[0], spec[1]));
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function allFiles(overrides = {}) {
  const files = [];
  for (const slot of SLOTS) {
    for (const locale of slot.locales) {
      const name = `${slot.prefix}-${locale}.png`;
      files.push([name, overrides[slot.prefix] === null ? null : (overrides[slot.prefix] ?? GOOD[slot.prefix])]);
    }
  }
  return files;
}

const gapsOf = (r) => r.rows.filter((row) => row.status === "gap");

test("accepts the sizes the iOS capture actually produces", () => {
  withDir(allFiles(), (dir) => {
    const r = checkCommitted(dir);
    assert.deepEqual(gapsOf(r).map((g) => g.file), []);
    assert.equal(r.rows.filter((row) => row.status === "ok").length, 6);
  });
});

test("fails a screenshot the store would refuse", () => {
  withDir(allFiles({ "iphone-6.9": [1000, 1000] }), (dir) => {
    const gaps = gapsOf(checkCommitted(dir));
    assert.deepEqual(gaps.map((g) => g.file), ["iphone-6.9-en.png", "iphone-6.9-ro.png"]);
    assert.match(gaps[0].message, /1000×1000 PNG, expected 1290×2796 or 1320×2868/);
  });
});

test("fails a missing required slot", () => {
  withDir(allFiles({ watch: null }), (dir) => {
    const gaps = gapsOf(checkCommitted(dir));
    assert.deepEqual(gaps.map((g) => g.file), ["watch-en.png", "watch-ro.png"]);
    assert.match(gaps[0].message, /missing/);
  });
});

test("a missing directory is every required slot missing, not a crash", () => {
  const r = checkCommitted(join(tmpdir(), `vatra-absent-${process.pid}-nope`));
  assert.deepEqual(gapsOf(r).map((g) => g.file).sort(), ["ipad-13-en.png", "ipad-13-ro.png", "iphone-6.9-en.png", "iphone-6.9-ro.png", "watch-en.png", "watch-ro.png"]);
});

test("a PNG no slot claims is reported, not failed", () => {
  withDir([...allFiles(), ["mac-2560x1600-en.png", [2560, 1600]]], (dir) => {
    const r = checkCommitted(dir);
    assert.deepEqual(gapsOf(r), []);
    assert.equal(r.notes.length, 1);
    assert.match(r.notes[0], /^mac-2560x1600-en\.png is not claimed/);
  });
});
