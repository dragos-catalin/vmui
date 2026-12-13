#!/usr/bin/env node
// Unit tests for scripts/ops/watch-vatra-submissions.mjs — run with
//   node --test scripts/ops/watch-vatra-submissions.test.mjs
//
// Only the PURE parts are exercised: the form-factor summary and the report shape. The network
// probes (Play listing, iTunes lookup, legal URLs) are deliberately NOT tested — that would make
// CI depend on Google / Apple being reachable, and the workflow already runs the probe for real.
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildFormFactors, buildReport, computeExit, readFormFactors } from "./watch-vatra-submissions.mjs";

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
  { bundleId: "ro.vatra.app", country: "us", url: "https://itunes.apple.com/x", status: 200, resultCount: 0, verdict: "NOT_LIVE", error: null },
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
