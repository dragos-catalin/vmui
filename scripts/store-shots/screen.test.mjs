// Unit tests for the onboarding-screen recogniser (screen.mjs). Run with `node --test`.
//
// The decisive test is the NEGATIVE control: a real in-app store screenshot of the same app family
// (iphone-6.9-en.png, a different aspect ratio) must NOT be classified onboarding. Without it a
// detector that simply "returns true" would pass every positive case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  distance,
  fingerprint,
  listTargets,
  loadReferences,
  looksLikeOnboarding,
  readPng,
  REPO_ROOT,
} from "./screen.mjs";

// Committed fixtures: a suite that reads its positive sample from `.copilot-tmp` (gitignored) fails on
// every clean checkout, which is how store-checks run 49318203390 failed its self-test in CI while
// passing here — and GitHub skips every later step of the job after a red one, so the gates this suite
// guards never ran. The fixtures live in the repo for that reason.
const SAMPLE_EN = join(REPO_ROOT, "scripts", "store-shots", "fixtures", "watch-onboarding-en.png");
const SAMPLE_RO = join(REPO_ROOT, "scripts", "store-shots", "fixtures", "watch-onboarding-ro.png");
const IN_APP_PHONE = join(REPO_ROOT, "store", "graphics", "appstore", "iphone-6.9-en.png");

test("readPng decodes a real screenshot and reports its dimensions", () => {
  const png = readPng(SAMPLE_EN);
  assert.equal(png.width, 416);
  assert.equal(png.height, 496);
  assert.equal(png.rgba.length, 416 * 496 * 4);
});

test("fingerprint of a 16-side aHash is 256 bits (64 hex chars) and stable", () => {
  const png = readPng(SAMPLE_EN);
  const a = fingerprint(png, 16);
  const b = fingerprint(png, 16);
  assert.equal(a.length, 64);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, b, "the same bytes must hash to the same fingerprint");
});

test("distance is zero for identical fingerprints and symmetric otherwise", () => {
  const a = fingerprint(readPng(SAMPLE_EN), 16);
  const b = fingerprint(readPng(IN_APP_PHONE), 16);
  assert.equal(distance(a, a), 0);
  assert.equal(distance(a, b), distance(b, a));
  assert.ok(distance(a, b) > 0);
});

test("POSITIVE: both onboarding samples are classified onboarding", () => {
  const en = looksLikeOnboarding(SAMPLE_EN);
  const ro = looksLikeOnboarding(SAMPLE_RO);
  assert.equal(en.onboarding, true, `en verdict: ${JSON.stringify(en)}`);
  assert.equal(ro.onboarding, true, `ro verdict: ${JSON.stringify(ro)}`);
});

test("NEGATIVE control: a real in-app phone screenshot is NOT onboarding", () => {
  const v = looksLikeOnboarding(IN_APP_PHONE);
  assert.equal(v.onboarding, false, `phone screenshot misread as onboarding: ${JSON.stringify(v)}`);
  // and it must fail by a wide margin, not sit on the threshold
  assert.ok(v.distance > v.threshold, `distance ${v.distance} did not exceed threshold ${v.threshold}`);
});

test("NEGATIVE control: every committed appstore shot is classified in-app via the CLI targets", () => {
  for (const file of listTargets(join(REPO_ROOT, "store", "graphics", "appstore"))) {
    const v = looksLikeOnboarding(file);
    assert.equal(v.onboarding, false, `${file} misread as onboarding: ${JSON.stringify(v)}`);
  }
});

test("the reference table is separable: positives are far closer than any negative", () => {
  const table = loadReferences();
  assert.ok(table.thresholdBasis.worstPositiveDistance < table.thresholdBasis.bestNegativeDistance);
  assert.ok(table.threshold >= table.thresholdBasis.worstPositiveDistance);
  assert.ok(table.threshold < table.thresholdBasis.bestNegativeDistance);
});

test("a garbage file throws a clear Error instead of returning a verdict", () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-screen-"));
  try {
    const garbage = join(dir, "not-a-png.png");
    writeFileSync(garbage, Buffer.from("this is definitely not a PNG", "utf8"));
    assert.throws(() => readPng(garbage), /not a PNG \(bad signature\)/);
    assert.throws(() => looksLikeOnboarding(garbage), /not a PNG/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a truncated PNG (valid signature, cut mid-chunk) throws a clear Error", () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-screen-"));
  try {
    // signature + a truncated IHDR chunk header (claims 13 bytes but has none)
    const truncated = join(dir, "truncated.png");
    const buf = Buffer.alloc(16);
    Buffer.from("89504e470d0a1a0a", "hex").copy(buf, 0);
    buf.writeUInt32BE(13, 8); // IHDR length says 13…
    buf.write("IHDR", 12, "ascii"); // …but no IHDR data / CRC follows
    writeFileSync(truncated, buf);
    assert.throws(() => readPng(truncated), /truncated "IHDR" chunk/);
    assert.throws(() => looksLikeOnboarding(truncated), /truncated/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The CI gate runs the CLI with --check, so that path must fail on an onboarding screen and pass on the
// committed set. Testing only the exported functions would leave the flag — the thing CI depends on —
// unproven.
test("CLI --check exits 1 on an onboarding screen and 0 on the committed shots", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const cli = resolve(here, "screen.mjs");
  const root = resolve(here, "..", "..");
  const runCli = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

  const onb = runCli([join(root, "scripts", "store-shots", "fixtures", "watch-onboarding-en.png"), "--check"]);
  assert.equal(onb.status, 1, onb.stdout + onb.stderr);
  assert.match(onb.stderr, /onboarding screen is not a store screenshot/);

  const committed = runCli([join(root, "store", "graphics", "appstore"), "--check"]);
  assert.equal(committed.status, 0, committed.stdout + committed.stderr);
});
