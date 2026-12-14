#!/usr/bin/env node
// Unit tests for scripts/ops/watch-vatra-submissions.mjs — run with
//   node --test scripts/ops/watch-vatra-submissions.test.mjs
//
// Only the PURE parts are exercised: the form-factor summary and the report shape. The network
// probes (Play listing, iTunes lookup, legal URLs) are deliberately NOT tested — that would make
// CI depend on Google / Apple being reachable, and the workflow already runs the probe for real.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildFormFactors,
  buildFormFactorAssets,
    assetsOnlyExit,
  buildReport,
  computeExit,
  parseDeclaredPatterns,
  readFormFactorAssets,
  readFormFactors,
} from "./watch-vatra-submissions.mjs";

// Mirrors apps/android/store/form-factors.json (MEASURED 2026-12-13).
const FIXTURE = {
  phone: { status: "submitted", artifact: "app-play-release.aab", versionCode: 3 },
  wear: {
    status: "published",
    artifact: "wear-release.aab",
    versionCode: 1000003,
    blocker:
      "Wear OS screenshots cannot be uploaded while the store listing is In review, and the opt-in is locked until they are",
  },
  tv: {
    status: "draft",
    artifact: "tv-release.aab",
    versionCode: 2000002,
    blocker:
      "Android TV screenshots need a real Android TV device with network debugging enabled (none reachable: no adb port open on the LAN)",
  },
};

// A report with no probe failures: Play NOT_LIVE is not an error; every legal URL answered 2xx.
const OK_PLAY = { id: "ro.vatra.home", url: "https://play.google.com/x", status: 404, nameFound: false, verdict: "NOT_LIVE", error: null };
const OK_APPLE = [
  { bundleId: "ro.vatra.home", country: "us", url: "https://itunes.apple.com/x", status: 200, resultCount: 0, verdict: "NOT_LIVE", error: null },
];
const OK_LEGAL = [
  {
    name: "demo /privacy",
    url: "https://x/privacy",
    attempts: [
      { status: 200, ok: true },
      { status: 200, ok: true },
    ],
    reachable: true,
    error: null,
  },
];

test("buildFormFactors: a missing file reads as absent, not an error", () => {
  const ff = buildFormFactors(null);
  assert.equal(ff.present, false);
  assert.deepEqual(ff.items, []);
  assert.deepEqual(ff.pending, []);

  // Reading a path that does not exist never throws either.
  const missing = readFormFactors(new URL("./does-not-exist-4f1a.json", import.meta.url));
  assert.equal(missing.present, false);
});

test("buildFormFactors: summarises each form factor and its status", () => {
  const ff = buildFormFactors(FIXTURE);
  assert.equal(ff.present, true);
  const byId = Object.fromEntries(ff.items.map((i) => [i.id, i]));

  assert.equal(byId.phone.status, "submitted");
  assert.equal(byId.phone.artifact, "app-play-release.aab");
  assert.equal(byId.phone.versionCode, 3);
  assert.equal(byId.phone.pending, false);
  assert.equal(byId.phone.blocker, null);

  assert.equal(byId.wear.status, "published");
  assert.equal(byId.wear.artifact, "wear-release.aab");
  assert.equal(byId.wear.versionCode, 1000003);
  assert.equal(byId.wear.pending, true);

  assert.equal(byId.tv.status, "draft");
  assert.equal(byId.tv.versionCode, 2000002);
  assert.equal(byId.tv.pending, true);
});

test("buildFormFactors: only items with a non-empty blocker are pending", () => {
  const ff = buildFormFactors({
    a: { status: "draft" },
    b: { status: "draft", blocker: "   " },
    c: { status: "draft", blocker: "needs a device" },
  });
  assert.deepEqual(
    ff.pending.map((p) => p.id),
    ["c"],
  );
});

test("buildFormFactors: unknown status falls back to 'unknown'; junk entries are skipped", () => {
  const ff = buildFormFactors({ a: { artifact: "x.aab" }, b: "not an object", c: 42 });
  assert.equal(ff.items.length, 1);
  assert.equal(ff.items[0].status, "unknown");
});

test("exit code: a pending form factor does NOT change it", () => {
  const base = buildReport({ play: OK_PLAY, apple: OK_APPLE, legal: OK_LEGAL, formFactors: buildFormFactors(null) });
  assert.equal(base.exit.code, 0);

  const withPending = buildReport({ play: OK_PLAY, apple: OK_APPLE, legal: OK_LEGAL, formFactors: buildFormFactors(FIXTURE) });
  assert.equal(withPending.exit.code, 0);
  assert.equal(withPending.formFactors.pending.length, 2);

  // Only an unreachable legal URL makes it exit 1.
  const unreachable = buildReport({
    play: OK_PLAY,
    apple: OK_APPLE,
    legal: [{ name: "product /privacy", url: "https://y/privacy", attempts: [{ status: null, ok: false }], reachable: false, error: "fetch failed" }],
    formFactors: buildFormFactors(FIXTURE),
  });
  assert.equal(unreachable.exit.code, 1);
});

test("JSON shape: the report carries a formFactors key", () => {
  const r = buildReport({ play: OK_PLAY, apple: OK_APPLE, legal: OK_LEGAL, formFactors: buildFormFactors(FIXTURE) });
  assert.ok("formFactors" in r);
  const json = JSON.parse(JSON.stringify(r));
  assert.ok("formFactors" in json);
  assert.equal(json.formFactors.present, true);
  assert.equal(json.formFactors.items.length, 3);
  assert.equal(typeof json.exit.code, "number");
  assert.deepEqual(computeExit(r), r.exit);
});

// ---------------------------------------------------------------------------------------------
// Repo-side asset check (buildFormFactorAssets). Units run against an in-memory filesystem (no
// disk, no network): a valid PNG whose bytes only need to carry a signature + IHDR, and a tiny
// { list, read } adapter keyed by repo-relative paths.
// ---------------------------------------------------------------------------------------------

/** A minimal PNG-shaped buffer: signature + IHDR carrying (w, h); `tag` varies the MD5. */
function mkPng(w, h, tag = 0, colourType = 2) {
  // 26 bytes: the IHDR fields the checker reads end at byte 25 (the colour type). A shorter buffer
  // silently drops that write — Buffer writes past the end are a no-op, not an error.
  const buf = Buffer.alloc(26);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8); // IHDR length
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(w, 16);
  buf.writeUInt32BE(h, 20);
  buf[24] = tag;
  buf[25] = colourType; // 2 = RGB, 6 = RGBA
  return buf;
}

/** In-memory `{ list, read }` rooted anywhere: matches by the repo-relative path suffix. */
function vfs(files) {
  const dirs = new Map();
  for (const p of Object.keys(files)) {
    const i = p.lastIndexOf("/");
    const d = p.slice(0, i);
    if (!dirs.has(d)) dirs.set(d, []);
    dirs.get(d).push(p.slice(i + 1));
  }
  const norm = (p) => p.replaceAll("\\", "/");
  return {
    list(dir) {
      const nd = norm(dir);
      for (const [d, names] of dirs) if (nd === d || nd.endsWith("/" + d) || nd.endsWith(d)) return names;
      return [];
    },
    read(file) {
      const nf = norm(file);
      const key = Object.keys(files).find((p) => nf === p || nf.endsWith("/" + p) || nf.endsWith(p));
      if (!key) throw new Error("ENOENT " + file);
      return files[key];
    },
  };
}

const RUN = (raw, files) => buildFormFactorAssets(raw, { root: "/repo", fs: vfs(files) });
const factor = (r, id) => r.factors.find((f) => f.id === id);

test("assets (all good): every declared graphic found, sized and unique", () => {
  const raw = { phone: {}, wear: {}, tv: {} };
  const files = {
    "store/graphics/phone-home.png": mkPng(1080, 1920, 1),
    "store/graphics/phone-alerts.png": mkPng(1080, 1920, 2),
    "store/graphics/wear-1-pair.png": mkPng(480, 480, 3),
    "store/graphics/androidtv-1.png": mkPng(1920, 1080, 4),
    "store/graphics/androidtv-2.png": mkPng(1920, 1080, 5),
    "store/graphics/tv-banner-1280x720.en.png": mkPng(1280, 720, 6),
    "store/graphics/tv-banner-1280x720.ro.png": mkPng(1280, 720, 7),
  };
  const r = RUN(raw, files);
  assert.equal(r.present, true);
  assert.equal(r.okCount, 3);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.invalid, []);
  assert.equal(factor(r, "phone").line, "phone: 2/2 screenshots OK");
  assert.equal(factor(r, "wear").line, "wear: 1/1 screenshots OK");
  assert.equal(factor(r, "tv").line, "tv: 2/2 screenshots + 2/2 banner OK");
});

test("assets (missing file): an absent group is reported, not thrown", () => {
  const r = RUN({ tv: {} }, { "store/graphics/tv-banner-1280x720.en.png": mkPng(1280, 720, 1) });
  const tv = factor(r, "tv");
  assert.equal(tv.status, "missing");
  assert.equal(tv.line, "tv: 0/1 screenshots + 1/1 banner missing (store/graphics/androidtv-*.png)");
  const shots = tv.groups.find((g) => g.kind === "screenshots");
  assert.equal(shots.found, 0);
  assert.equal(shots.status, "missing");
});

test("assets (wrong dimension): a below-minimum TV screenshot is the exact finding", () => {
  // 1024×768 is 16:9-shaped but below Play's 1366×768 floor for Android TV.
  const r = RUN(
    { tv: {} },
    { "store/graphics/androidtv-1.png": mkPng(1024, 768, 1), "store/graphics/tv-banner-1280x720.en.png": mkPng(1280, 720, 2) },
  );
  const tv = factor(r, "tv");
  assert.equal(tv.status, "invalid");
  assert.equal(tv.line, "tv: 0/1 screenshots + 1/1 banner invalid");
  assert.equal(tv.groups.find((g) => g.kind === "screenshots").files[0].reason, "below 1366×768 (1024×768)");

  // A Wear shot that is neither square nor 16:9 fails the phone/Wear rule.
  // A Wear shot is held to Play's Wear rule: exactly square, 384–3840, no transparency.
  const wear = RUN({ wear: {} }, { "store/graphics/wear-1-pair.png": mkPng(480, 500, 1) });
  assert.equal(
    factor(wear, "wear").groups[0].files[0].reason,
    "not square (480×500)",
  );
});

test("assets (duplicate MD5): the second identical screenshot names the first", () => {
  const same = mkPng(480, 480, 9);
  const r = RUN({ wear: {} }, { "store/graphics/wear-a.png": same, "store/graphics/wear-b.png": same });
  const wear = factor(r, "wear");
  assert.equal(wear.status, "invalid");
  assert.equal(wear.line, "wear: 1/2 screenshots invalid");
  const reps = wear.groups[0].files.map((f) => f.reason);
  assert.equal(reps[0], null);
  assert.equal(reps[1], "duplicate of store/graphics/wear-a.png");
});

test("assets (invalid PNG header): bad signature and a too-short buffer are named exactly", () => {
  const r = RUN(
    { tv: {} },
    {
      "store/graphics/androidtv-a.png": Buffer.from("xxxxxxxxxx"), // 10 bytes -> too short
      "store/graphics/androidtv-b.png": Buffer.from("this is not a png file at all!!"), // ≥24, bad sig
      "store/graphics/tv-banner-1280x720.en.png": mkPng(1280, 720, 1),
    },
  );
  const tv = factor(r, "tv");
  assert.equal(tv.status, "invalid");
  assert.equal(tv.line, "tv: 0/2 screenshots + 1/1 banner invalid");
  const reasons = tv.groups.find((g) => g.kind === "screenshots").files.map((f) => f.reason);
  assert.ok(reasons.includes("too short for a PNG header"));
  assert.ok(reasons.includes("not a PNG (bad signature)"));
});

test("assets: a free-text 'screenshots' declaration drives the check and the groups", () => {
  // The exact shape apps/android/store/form-factors.json uses today for tv.
  const declared =
    "store/graphics/androidtv-{1-rooms,2-device-focus,3-living-room,4-kitchen-office,5-join-a-home}.png + " +
    "store/graphics/tv-banner-1280x720.{en,ro}.png, captured on the Bedroom TV (adb 192.168.100.31:44871), " +
    "see store/graphics/androidtv-shots.md";
  const patterns = parseDeclaredPatterns(declared);
  assert.equal(patterns.length, 7);
  assert.ok(patterns.includes("store/graphics/androidtv-1-rooms.png"));
  assert.ok(patterns.includes("store/graphics/tv-banner-1280x720.ro.png"));
  assert.ok(!patterns.some((p) => p.endsWith(".md")));

  const files = {
    "store/graphics/androidtv-1-rooms.png": mkPng(1920, 1080, 1),
    "store/graphics/androidtv-2-device-focus.png": mkPng(1920, 1080, 2),
    "store/graphics/androidtv-3-living-room.png": mkPng(1920, 1080, 3),
    "store/graphics/androidtv-4-kitchen-office.png": mkPng(1920, 1080, 4),
    "store/graphics/androidtv-5-join-a-home.png": mkPng(1920, 1080, 5),
    "store/graphics/tv-banner-1280x720.en.png": mkPng(1280, 720, 6),
    "store/graphics/tv-banner-1280x720.ro.png": mkPng(1280, 720, 7),
  };
  const r = RUN({ tv: { screenshots: declared } }, files);
  assert.equal(factor(r, "tv").line, "tv: 5/5 screenshots + 2/2 banner OK");
});

test("exit code: the asset block never changes it (even when everything is missing)", () => {
  const withAssets = buildReport({
    play: OK_PLAY,
    apple: OK_APPLE,
    legal: OK_LEGAL,
    formFactors: buildFormFactors(FIXTURE),
    formFactorAssets: RUN({ phone: {}, wear: {}, tv: {} }, {}),
  });
  assert.equal(withAssets.exit.code, 0); // all three missing, still 0
  const json = JSON.parse(JSON.stringify(withAssets));
  assert.ok("formFactorAssets" in json);
  assert.equal(json.formFactorAssets.factors.length, 3);
  assert.equal(json.formFactorAssets.okCount, 0);
  assert.deepEqual(json.formFactorAssets.missing.map((f) => f.id), ["phone", "wear", "tv"]);

  // A report built without an asset section still carries the key (present:false).
  const bare = buildReport({ play: OK_PLAY, apple: OK_APPLE, legal: OK_LEGAL, formFactors: buildFormFactors(null) });
  assert.equal(bare.formFactorAssets.present, false);
  assert.equal(bare.exit.code, 0);
});

test("integration: finds the REAL graphics present in this repo (MEASURED 2026-12-13)", () => {
  // Reads the committed apps/android/store/form-factors.json and the files on disk. tv and wear
  // sets exist, so the tool must report them OK — a missing report here means the tool is broken.
  const r = readFormFactorAssets();
  assert.equal(r.present, true);
  assert.equal(factor(r, "tv").status, "ok");
  assert.equal(factor(r, "tv").line, "tv: 5/5 screenshots + 2/2 banner OK");
  assert.equal(factor(r, "wear").status, "ok");
  assert.equal(factor(r, "wear").line, "wear: 6/6 screenshots OK");
});

// Wear OS screenshots: Play's own wording is "PNG or JPEG with no transparency". The watch hands
// out RGBA frames, so an alpha channel is the trap this rule exists to catch.
test("assets (wear): an RGBA square screenshot is INVALID — Play refuses transparency", () => {
  const files = { "store/graphics/wear-1.png": mkPng(480, 480, 1, 6) };
  const r = RUN({ wear: { screenshots: "store/graphics/wear-*.png" } }, files);
  const f = factor(r, "wear");
  assert.equal(f.status, "invalid");
  assert.match(f.line, /wear: 0\/1 screenshots invalid/);
  assert.match(f.groups[0].files[0].reason, /alpha channel \(colour type 6\)/);
});

test("assets (wear): the same frame flattened to RGB is OK", () => {
  const files = { "store/graphics/wear-1.png": mkPng(480, 480, 1, 2) };
  const r = RUN({ wear: { screenshots: "store/graphics/wear-*.png" } }, files);
  const f = factor(r, "wear");
  assert.equal(f.status, "ok");
  assert.equal(f.groups[0].files[0].colourType, 2);
});

test("assets (wear): a non-square frame is invalid even when it is opaque", () => {
  const files = { "store/graphics/wear-1.png": mkPng(480, 300, 1, 2) };
  const r = RUN({ wear: { screenshots: "store/graphics/wear-*.png" } }, files);
  assert.match(factor(r, "wear").groups[0].files[0].reason, /not square \(480×300\)/);
});

// The `--assets-only` decision (the mode CI runs): pure, so it is asserted instead of trusted.
test("assetsOnlyExit: 0 when every declared factor is usable, 1 on any gap, 0 without a report", () => {
  assert.equal(assetsOnlyExit({ present: false }), 0);
  assert.equal(assetsOnlyExit({ present: true, factors: [{ status: "ok" }, { status: "ok" }] }), 0);
  assert.equal(assetsOnlyExit({ present: true, factors: [{ status: "ok" }, { status: "missing" }] }), 1);
  assert.equal(assetsOnlyExit({ present: true, factors: [{ status: "invalid" }] }), 1);
});
