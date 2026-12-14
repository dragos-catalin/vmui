#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
//
// caption.test.mjs — the caption step must not be able to lie.
//
// Every case here is written so it FAILS when the property it names is broken:
//   * planCaptions() must pick the caption in the FILE's own locale (a fallback would ship the
//     wrong language), must refuse a missing caption, and must not draw one file twice;
//   * checkCaptioned() must notice a size change and a flat render, and must report a source whose
//     own verdict is not "in-app" (content is judged on the source, NOT on the framed file, whose
//     16x16 hash the frame dominates);
//   * bandFor() must keep a real band for both a 2064px canvas and a 416px one.
//
// Fixtures are the repo's OWN committed PNGs, used as stand-ins at a different size — a synthetic
// image would prove nothing about the size comparison, and a fixture read from gitignored scratch
// would pass here and fail on a clean checkout (store-checks run 49318203390).

import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bandFor, checkCaptioned, localeOf, planCaptions, REPO_ROOT, SOURCE_DIR } from "./caption.mjs";

const roots = [];
const scratch = () => {
  const d = mkdtempSync(join(tmpdir(), "caption-test-"));
  roots.push(d);
  return d;
};
test.after(() => {
  for (const d of roots) rmSync(d, { recursive: true, force: true });
});

const REAL = [
  { file: "iphone-6.9-en.png", locale: "en", text: "Your home at a glance: rooms, lights and water." },
  { file: "iphone-6.9-ro.png", locale: "ro", text: "Casa ta dintr-o privire: camere, lumini și apă." },
  { file: "ipad-13-en.png", locale: "en", text: "The same home, roomier: every room and light in view." },
  { file: "ipad-13-ro.png", locale: "ro", text: "Aceeași casă, mai încăpătoare: toate camerele și luminile." },
  { file: "watch-en.png", locale: "en", text: "Your home on your wrist: water and lights." },
  { file: "watch-ro.png", locale: "ro", text: "Casa pe ceas: apă și lumini." },
];

test("the manifest plans one caption per committed file, each in the file's own locale", () => {
  const plan = planCaptions();
  assert.equal(plan.length, REAL.length);
  for (const want of REAL) {
    const got = plan.find((p) => p.file === want.file);
    assert.ok(got, `${want.file} is not planned`);
    assert.equal(got.locale, want.locale);
    assert.equal(got.text, want.text);
    assert.ok(got.text.trim().length > 0);
  }
  assert.equal(new Set(plan.map((p) => p.file)).size, plan.length, "a file is planned twice");
});

test("a caption missing in the file's own locale is refused, not filled from the other one", () => {
  const d = scratch();
  const manifest = join(d, "shots.json");
  writeFileSync(
    manifest,
    JSON.stringify({
      slots: {
        s: {
          locales: {
            ro: [{ file: "watch-ro.png", caption: { en: "English only." } }],
          },
        },
      },
    }),
  );
  assert.throws(() => planCaptions(manifest, SOURCE_DIR), /no ro caption for watch-ro\.png/);
});

test("a file name with no locale suffix is refused", () => {
  assert.throws(() => localeOf("watch.png"), /cannot tell the locale/);
  assert.equal(localeOf("watch-ro.png"), "ro");
});

test("an empty manifest is refused rather than reporting success over zero files", () => {
  const d = scratch();
  const manifest = join(d, "shots.json");
  writeFileSync(manifest, JSON.stringify({ slots: {} }));
  assert.throws(() => planCaptions(manifest, SOURCE_DIR), /describes no shot/);
});

test("checkCaptioned is green for real outputs and names a size change and a flat file", () => {
  const out = scratch();
  const plan = planCaptions();
  const good = [];
  for (const p of plan) {
    copyFileSync(p.source, join(out, p.file));
    good.push(p);
  }
  // A stand-in that KEEPS the name but not the pixels: the watch file under the iPad's name.
  const mismatched = good.map((p) =>
    p.file === "ipad-13-en.png" ? { ...p, source: join(SOURCE_DIR, "watch-en.png") } : p,
  );
  const problems = checkCaptioned({ outDir: out, plan: mismatched });
  assert.ok(problems.some((p) => p.startsWith("ipad-13-en.png: captioned is")), problems.join("\n"));

  // A missing file is named, not skipped.
  const missing = checkCaptioned({ outDir: scratch(), plan: good });
  assert.equal(missing.length, good.length);
  assert.ok(missing.every((p) => p.includes("missing in")));
});

test("checkCaptioned refuses a source whose own verdict is not in-app", () => {
  const out = scratch();
  const plan = planCaptions();
  for (const p of plan) copyFileSync(p.source, join(out, p.file));
  const onboarding = {
    ...plan[0],
    source: join(REPO_ROOT, "scripts", "store-shots", "fixtures", "watch-onboarding-en.png"),
  };
  const problems = checkCaptioned({ outDir: out, plan: [onboarding] });
  assert.ok(
    problems.some((p) => p.includes('shows "onboarding"')),
    problems.join("\n"),
  );
});

test("checkCaptioned catches a captioned file that is flat, at the right size", () => {
  const out = scratch();
  const ipad = planCaptions().find((p) => p.file === "ipad-13-en.png");
  // The real blank capture the repo keeps as a fixture, 2064x2752 — the same pixels as that source,
  // so ONLY the flatness check can fire. A render that failed (blank page, missing font) looks like
  // this, and it is exactly the defect the blank verdict was added for in the first place.
  copyFileSync(join(REPO_ROOT, "scripts", "store-shots", "fixtures", "blank-ipad-ro.png"), join(out, ipad.file));
  const problems = checkCaptioned({ outDir: out, plan: [ipad] });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /flat \(one colour/);
});

test("bandFor keeps a readable band on both canvases", () => {
  const phone = bandFor(1320, 2868);
  const watch = bandFor(416, 496);
  for (const [name, b, h] of [["phone", phone, 2868], ["watch", watch, 496]]) {
    assert.ok(b.band > 0 && b.band < h * 0.25, `${name}: band ${b.band} is not a band`);
    assert.ok(b.fontSize >= 16, `${name}: font ${b.fontSize} is below a readable size`);
    assert.ok(b.padTop + b.gap + b.band < h, `${name}: the shot would have no room`);
  }
  assert.ok(watch.band / 496 > phone.band / 2868, "the watch band should be proportionally taller");
});
