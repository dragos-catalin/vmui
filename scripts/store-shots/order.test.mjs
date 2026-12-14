// Unit tests for the App Store shot-order manifest gate. Every case builds a throwaway fixture
// directory — its own committed PNGs (real PNG headers) and listing files — so the tests never depend
// on the in-flight Apple Watch captures existing in the repo, and never touch the real store files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadOrder, orderedPlan, captions, validate } from "./order.mjs";

/** Minimal PNG: imageSize() reads the IHDR only, so the signature plus dimensions is enough. */
function png(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a", "hex").copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

/** Every filename the manifest lists, across all slots and locales. */
function manifestFiles(order) {
  const out = [];
  for (const slot of Object.values(order.slots)) {
    for (const list of Object.values(slot.locales ?? {})) {
      for (const e of list) if (e && typeof e.file === "string") out.push(e.file);
    }
  }
  return [...new Set(out)];
}

/**
 * Build a self-contained fixture: a copy of the REAL manifest (so it always matches the schema the
 * repo ships) with a valid PNG for every file it lists, plus the two listing locales. `mutateManifest`
 * edits the manifest copy before it is written; `after` runs once everything is on disk, for cases
 * that add or remove a committed PNG. Returns the fixture root.
 */
function makeFixture({ mutateManifest, after } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vatra-order-"));
  const shotsDir = join(dir, "store", "graphics", "appstore");
  const listingDir = join(dir, "store", "listing");
  mkdirSync(shotsDir, { recursive: true });
  mkdirSync(listingDir, { recursive: true });
  for (const loc of ["en", "ro"]) writeFileSync(join(listingDir, `apple-appstore.${loc}.json`), "{}\n");

  // PNGs for every file the REAL manifest lists — including the watch pair, so the happy path is
  // independent of whether the in-flight capture has landed them in the repo yet.
  for (const f of manifestFiles(loadOrder())) writeFileSync(join(shotsDir, f), png(1320, 2868));

  const order = structuredClone(loadOrder());
  if (mutateManifest) mutateManifest(order);
  writeFileSync(join(shotsDir, "shots.json"), JSON.stringify(order, null, 2));
  if (after) after(dir, order);
  return dir;
}

function withFixture(opts, fn) {
  const dir = makeFixture(opts);
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("happy path: the manifest validates against its own committed files", () => {
  withFixture({}, (dir) => {
    const r = validate({ root: dir });
    assert.equal(r.slots.length, 3);
    assert.ok(r.files.includes("iphone-6.9-en.png"));
    assert.ok(r.files.includes("watch-en.png"));
  });
});

test("orderedPlan and captions expose the locale-specific caption, in order", () => {
  withFixture({}, (dir) => {
    const plan = orderedPlan("appstore-iphone-69", "en", { root: dir });
    assert.equal(plan.length, 1);
    assert.equal(plan[0].file, "iphone-6.9-en.png");
    assert.equal(plan[0].caption, captions("appstore-iphone-69", "en", { root: dir })[0]);
    assert.match(captions("appstore-iphone-69", "ro", { root: dir })[0], /Casa/);
  });
});

test("fails a listed file that is not on disk, naming the file and field", () => {
  withFixture({ after: (dir) => rmSync(join(dir, "store", "graphics", "appstore", "watch-en.png")) }, (dir) => {
    assert.throws(
      () => validate({ root: dir }),
      (e) => {
        assert.match(e.message, /watch-en\.png/);
        assert.match(e.message, /field "file"/);
        assert.match(e.message, /does not exist/);
        return true;
      },
    );
  });
});

test("fails a committed PNG that no slot lists, naming the file and field", () => {
  withFixture(
    { after: (dir) => writeFileSync(join(dir, "store", "graphics", "appstore", "mac-2560x1600-en.png"), png(2560, 1600)) },
    (dir) => {
      assert.throws(
        () => validate({ root: dir }),
        (e) => {
          assert.match(e.message, /mac-2560x1600-en\.png/);
          assert.match(e.message, /not listed by any slot/);
          assert.match(e.message, /field "file"/);
          return true;
        },
      );
    },
  );
});

test("fails a caption missing in the ro locale, naming the file and field", () => {
  withFixture(
    { mutateManifest: (o) => delete o.slots["appstore-iphone-69"].locales.en[0].caption.ro },
    (dir) => {
      assert.throws(
        () => validate({ root: dir }),
        (e) => {
          assert.match(e.message, /iphone-6\.9-en\.png/);
          assert.match(e.message, /caption\.ro/);
          return true;
        },
      );
    },
  );
});

test("fails a caption longer than 60 characters, naming the file and field", () => {
  const long = "x".repeat(61);
  withFixture(
    { mutateManifest: (o) => (o.slots["appstore-ipad-129"].locales.en[0].caption.en = long) },
    (dir) => {
      assert.throws(
        () => validate({ root: dir }),
        (e) => {
          assert.match(e.message, /ipad-13-en\.png/);
          assert.match(e.message, /caption\.en/);
          assert.match(e.message, /61 chars/);
          return true;
        },
      );
    },
  );
});

test("fails two entries in one slot+locale that share a file, naming the file and field", () => {
  withFixture(
    {
      mutateManifest: (o) =>
        o.slots["appstore-iphone-69"].locales.en.push({
          file: "iphone-6.9-en.png",
          caption: { en: "dup", ro: "dup" },
          why: "duplicate",
        }),
    },
    (dir) => {
      assert.throws(
        () => validate({ root: dir }),
        (e) => {
          assert.match(e.message, /iphone-6\.9-en\.png/);
          assert.match(e.message, /listed twice/);
          assert.match(e.message, /field "file"/);
          return true;
        },
      );
    },
  );
});

test("fails a listing locale the manifest gives no order", () => {
  withFixture(
    { after: (dir) => writeFileSync(join(dir, "store", "listing", "apple-appstore.de.json"), "{}\n") },
    (dir) => {
      assert.throws(
        () => validate({ root: dir }),
        (e) => {
          assert.match(e.message, /appstore-iphone-69/);
          assert.match(e.message, /locales\.de/);
          return true;
        },
      );
    },
  );
});
