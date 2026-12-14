#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
//
// caption.mjs — draw the intended caption onto the App Store screenshots.
//
// WHY this file exists. App Store Connect has NO per-screenshot caption field for iOS
// screenshots: what a shopper reads is whatever text is already inside the PNG. The intent
// (order + the wording per shot, in both locales) already lives in
// store/graphics/appstore/shots.json; until this script existed that intent was a comment
// nothing ever drew, so `caption` never reached a shopper.
//
//   node scripts/store-shots/caption.mjs            write store/graphics/appstore/captioned/*
//   node scripts/store-shots/caption.mjs --check    assert each captioned file exists and kept
//                                                   the exact pixel size of its source
//   node scripts/store-shots/caption.mjs --out <dir>
//
// The committed store screenshots are NEVER modified: the captioned files go to a separate
// directory (`captioned/`), so the store set is swapped only after a human has looked at the
// result. Nothing here renames a file or touches shots.json.
//
// HOW the raster is produced — the same house pattern as store/scripts/make-store-graphics.mjs,
// with NO new dependency: the shot is placed in an HTML page at exactly its own pixel size, the
// caption is drawn over it with the brand webfonts (Inter Tight / Inter, inlined as base64 woff2
// from the same node_modules paths) and Playwright — already a dev dependency, with a cached
// Chromium — screenshots the page 1:1. If Playwright or Chromium is unavailable the script says
// so and exits non-zero rather than writing a half-rendered file.
//
// Sizes are ASSERTED, never assumed: a captioned file whose pixel size differs from its source
// is a defect (both the App Store size gate and the shopper's layout depend on it), so the render
// path re-reads every file it wrote and fails on a mismatch, and --check re-proves it later.
//
// Colour: the band is the brand HEARTH (#1d140f) at 94 % over the shot and the text is FG
// (#f5ede4) — the pair store/scripts/make-store-graphics.mjs already uses for its posters and
// that brand/contrast-pairs.json carries. Nothing else is drawn: no shadow, no logo, no arrow.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readPng, uniformity, verdict } from "./screen.mjs";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SOURCE_DIR = join(REPO_ROOT, "store", "graphics", "appstore");
export const DEFAULT_OUT_DIR = join(SOURCE_DIR, "captioned");
export const MANIFEST = join(SOURCE_DIR, "shots.json");

// Synchronous stdout: the Playwright process keeps the event loop alive, so main() ends with an
// explicit exit and an async write could be truncated (same reason as make-store-graphics.mjs).
const log = (s = "") => writeSync(1, `${s}\n`);

const HEARTH = "#1d140f";
const FG = "#f5ede4";
const EMBER = "#ec7b38";
const FONT_TIGHT = join(
  REPO_ROOT,
  "node_modules/@fontsource-variable/inter-tight/files/inter-tight-latin-ext-wght-normal.woff2",
);
const FONT_INTER = join(
  REPO_ROOT,
  "node_modules/@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2",
);

/** The locale a committed file belongs to, from its name: `…-en.png` / `…-ro.png`. */
export function localeOf(file) {
  const m = /-(en|ro)\.png$/.exec(file);
  if (!m) throw new Error(`caption: cannot tell the locale of "${file}" (expected -en.png or -ro.png)`);
  return m[1];
}

/**
 * What to draw, read from the manifest: one entry per committed file. A caption missing in the
 * file's own locale is a hard error — a shot with no text is exactly the state this script exists
 * to end, and a fallback to the other locale would ship the wrong language silently.
 *
 * @returns {Array<{slot: string, file: string, locale: 'en'|'ro', text: string, source: string}>}
 */
export function planCaptions(manifest = MANIFEST, sourceDir = SOURCE_DIR) {
  const m = JSON.parse(readFileSync(manifest, "utf8"));
  const plan = [];
  const seen = new Set();
  for (const [slot, def] of Object.entries(m.slots ?? {})) {
    for (const entries of Object.values(def.locales ?? {})) {
      for (const e of entries ?? []) {
        if (seen.has(e.file)) continue;
        const locale = localeOf(e.file);
        const text = ((e.caption ?? {})[locale] ?? "").trim();
        if (!text) throw new Error(`caption: no ${locale} caption for ${e.file} (slot ${slot})`);
        seen.add(e.file);
        plan.push({ slot, file: e.file, locale, text, source: join(sourceDir, e.file) });
      }
    }
  }
  if (plan.length === 0) throw new Error(`caption: ${manifest} describes no shot`);
  return plan;
}

/**
 * Every captioned file must exist and keep the EXACT pixel size of its source. Returns a list of
 * problems (empty = good) so callers can decide; main() prints them and exits non-zero.
 */
export function checkCaptioned({ outDir = DEFAULT_OUT_DIR, plan = planCaptions() } = {}) {
  const problems = [];
  for (const p of plan) {
    // The CONTENT verdict is taken from the SOURCE, because the frame dominates a 16x16 average
    // hash: measured on a captioned watch shot the distance to the onboarding reference falls to
    // 70 against a threshold of 68, i.e. re-judging the framed file would be one bit from a false
    // "onboarding". The source is the picture; the frame is decoration around it.
    const { verdict: srcVerdict } = verdict(p.source);
    if (srcVerdict !== "in-app") {
      problems.push(`${p.file}: its source shows "${srcVerdict}", so it must not be captioned or shipped`);
    }
    const out = join(outDir, p.file);
    if (!existsSync(out)) {
      problems.push(`${p.file}: missing in ${outDir}`);
      continue;
    }
    const src = readPng(p.source);
    const got = readPng(out);
    if (src.width !== got.width || src.height !== got.height) {
      problems.push(
        `${p.file}: captioned is ${got.width}x${got.height}, source is ${src.width}x${src.height}`,
      );
    }
    // A render that failed (blank page, missing font) still has the right size, so prove the file
    // is a picture: the band plus the shot can never be one flat colour.
    const { uniformFraction } = uniformity(got);
    if (uniformFraction >= 0.97) {
      problems.push(
        `${p.file}: the captioned file is flat (one colour on ${(uniformFraction * 100).toFixed(1)}% of the sample)`,
      );
    }
  }
  return problems;
}

/**
 * Playwright refuses to launch if the browser build IT expects is not cached, while any cached
 * Chromium renders a page fine. Same resolver as store/scripts/make-store-graphics.mjs (copied on
 * purpose: importing that file would run its whole generator). Returns null to use the default.
 */
function resolveChromiumExecutable() {
  const root =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "ms-playwright") : null) ||
    (process.env.HOME ? join(process.env.HOME, ".cache", "ms-playwright") : null);
  if (!root || !existsSync(root)) return null;
  const builds = readdirSync(root)
    .filter((d) => /^chromium(_headless_shell)?-\d+$/.test(d))
    .map((d) => ({ d, n: Number(d.slice(d.lastIndexOf("-") + 1)), shell: d.includes("headless") }))
    .sort((a, b) => b.n - a.n || Number(a.shell) - Number(b.shell));
  for (const b of builds) {
    const candidates = [
      join(root, b.d, "chrome-win64", "chrome.exe"),
      join(root, b.d, "chrome-win", "chrome.exe"),
      join(root, b.d, "chrome-headless-shell-win64", "chrome-headless-shell.exe"),
      join(root, b.d, "chrome-linux", "chrome"),
      join(root, b.d, "chrome-headless-shell-linux64", "chrome-headless-shell"),
      join(root, b.d, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
    ];
    for (const c of candidates) if (existsSync(c)) return c;
  }
  return null;
}

function fontFace(name, path) {
  if (!existsSync(path)) return "";
  const b64 = readFileSync(path).toString("base64");
  return `@font-face{font-family:'${name}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:100 900;font-style:normal;}`;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/**
 * The layout for one canvas: a band at the bottom for the caption, and the shot scaled to fit
 * everything above it. The shot is NEVER cropped or covered — an earlier revision drew the band
 * OVER the bottom of the picture and hid the app's own tab bar, which is a store defect (Apple
 * 2.3.3 wants the app visibly in use, navigation included):
 *
 *   +--------------------------+   the hearth
 *   |        the shot,         |   scaled with `object-fit: contain`, aspect preserved
 *   |        never cropped     |
 *   +--------------------------+   ember rule
 *   |        the caption       |
 *   +--------------------------+
 *
 * The knobs are ratios of the canvas so one definition covers 416x496 and 2064x2752 alike.
 */
export function bandFor(width, height) {
  const small = width < 600;
  return {
    band: Math.round(height * (small ? 0.18 : 0.13)),
    fontSize: Math.round(width * (small ? 0.055 : 0.038)),
    rule: Math.max(2, Math.round(width * 0.0022)),
    padX: Math.round(width * (small ? 0.05 : 0.06)),
    padTop: Math.round(height * 0.03),
    gap: Math.round(height * 0.02),
  };
}

function pageHtml({ dataUri, text, width, height, fontSize, band, rule, padX, padTop, gap }) {
  const frameH = height - padTop - gap - band;
  const css = `
    html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;background:${HEARTH}}
    .frame{position:absolute;left:${padX}px;top:${padTop}px;width:${width - 2 * padX}px;height:${frameH}px}
    .frame img{width:100%;height:100%;object-fit:contain;display:block}
    .band{position:absolute;left:0;right:0;bottom:0;height:${band}px;background:${HEARTH};display:flex;align-items:center;justify-content:center}
    .band::before{content:'';position:absolute;left:0;right:0;top:0;height:${rule}px;background:${EMBER}}
    #cap{font-family:'Inter Tight','Inter','Segoe UI',system-ui,sans-serif;font-weight:600;font-size:${fontSize}px;line-height:1.22;letter-spacing:-0.01em;color:${FG};text-align:center;max-width:${Math.round(width * 0.88)}px;margin:0}
    ${fontFace("Inter Tight", FONT_TIGHT)}
    ${fontFace("Inter", FONT_INTER)}
  `;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="frame"><img src="${dataUri}" alt=""></div><div class="band"><p id="cap">${escapeHtml(text)}</p></div></body></html>`;
}

async function renderOne(browser, item, outDir) {
  const src = readPng(item.source);
  const { verdict: srcVerdict } = verdict(item.source);
  if (srcVerdict !== "in-app") {
    throw new Error(
      `${item.file}: its source shows "${srcVerdict}" — a caption would make a bad capture look intentional`,
    );
  }
  const { band, fontSize, rule, padX, padTop, gap } = bandFor(src.width, src.height);
  const dataUri = `data:image/png;base64,${readFileSync(item.source).toString("base64")}`;
  // The viewport IS the canvas: a clip larger than the viewport is refused by Playwright, and a
  // screenshot of a 1x1 viewport would silently return the wrong picture.
  const page = await browser.newPage({
    viewport: { width: src.width, height: src.height },
    deviceScaleFactor: 1,
  });
  try {
    // Shrink the type until the caption fits the band. A band the text overflows is a defect, not a
    // style choice, so the loop FAILS rather than letting the last attempt through.
    let size = fontSize;
    let textHeight = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      const html = pageHtml({
        dataUri,
        text: item.text,
        width: src.width,
        height: src.height,
        fontSize: size,
        band,
        rule,
        padX,
        padTop,
        gap,
      });
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate(async () => {
        await (document.fonts && document.fonts.ready);
        await Promise.all([...document.images].map((i) => (i.decode ? i.decode().catch(() => {}) : null)));
      });
      textHeight = await page.evaluate(() => document.getElementById("cap").getBoundingClientRect().height);
      if (textHeight <= band - 2 * Math.round(band * 0.12)) break;
      size = Math.round(size * 0.88);
    }
    if (textHeight > band) {
      throw new Error(
        `${item.file}: the caption needs ${Math.round(textHeight)}px but the band is ${band}px — shorten the caption in shots.json`,
      );
    }

    const shot = await page.screenshot({ type: "png" });
    const out = join(outDir, item.file);
    writeFileSync(out, shot);
    const back = readPng(out);
    if (back.width !== src.width || back.height !== src.height) {
      throw new Error(`${item.file}: wrote ${back.width}x${back.height}, source is ${src.width}x${src.height}`);
    }
    return { file: item.file, locale: item.locale, size: `${back.width}x${back.height}`, bytes: shot.length, fontSize: size };
  } finally {
    await page.close().catch(() => {});
  }
}

async function render(plan, outDir) {
  let chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch {
    log("Playwright is not available (pnpm exec playwright install chromium) — cannot draw the captions.");
    return 2;
  }
  mkdirSync(outDir, { recursive: true });
  let browser;
  try {
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch(executablePath ? { executablePath } : {});
  } catch (e) {
    log(`Chromium could not launch (${String(e.message).split("\n")[0]}) — cannot draw the captions.`);
    return 2;
  }
  try {
    for (const item of plan) {
      const r = await renderOne(browser, item, outDir);
      log(`  ${r.file}  ${r.size}  ${r.bytes}B  ${r.locale}  font ${r.fontSize}px  OK`);
    }
  } finally {
    // best-effort close: the cached Chromium build may not answer, so do not await it
    browser.close().catch(() => {});
  }
  return 0;
}

const HELP = `store-shots - caption (draw the intended caption onto the App Store shots)

  node scripts/store-shots/caption.mjs [--out <dir>]   draw them into <dir>
                                                       (default store/graphics/appstore/captioned)
  node scripts/store-shots/caption.mjs --check [--out <dir>]
                                                       assert every captioned file exists and has
                                                       the exact pixel size of its source
  node scripts/store-shots/caption.mjs --help

The captions and their order come from store/graphics/appstore/shots.json; nothing is renamed and
the committed store screenshots are never modified.`;

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    log(HELP);
    return 0;
  }
  const i = argv.indexOf("--out");
  const outDir = i >= 0 && argv[i + 1] ? resolve(argv[i + 1]) : DEFAULT_OUT_DIR;
  const plan = planCaptions();

  if (argv.includes("--check")) {
    const problems = checkCaptioned({ outDir, plan });
    for (const p of problems) log(`  ${p}`);
    if (problems.length) {
      log(`caption: ${problems.length} of ${plan.length} captioned file(s) are wrong in ${outDir}`);
      return 1;
    }
    log(`caption: ${plan.length}/${plan.length} captioned file(s) match their source, at the same size`);
    return 0;
  }

  log(`caption: drawing ${plan.length} caption(s) into ${outDir}`);
  const rc = await render(plan, outDir);
  if (rc !== 0) return rc;
  const problems = checkCaptioned({ outDir, plan });
  for (const p of problems) log(`  ${p}`);
  if (problems.length) return 1;
  log(`caption: DONE - ${plan.length} file(s), each at the exact size of its source`);
  return 0;
}

const invokedDirectly =
  !!process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (invokedDirectly) {
  main(process.argv.slice(2))
    .then((rc) => process.exit(rc))
    .catch((e) => {
      writeSync(2, `${e.message}\n`);
      process.exit(1);
    });
}
