#!/usr/bin/env node
// Generates the store graphics for every store from the Vatra brand sources.
//
//   node store/scripts/make-store-graphics.mjs
//
// Outputs (store/graphics/):
//   play-icon-512.png               Google Play app icon            512x512   (PNG, no alpha)
//   play-feature-1024x500.{en,ro}.png   Google Play feature graphic 1024x500  (PNG, no alpha)
//   microsoft-logo-300.png           Microsoft Store 1:1 logo        300x300   (PNG, no alpha)
//   microsoft-poster-720x1080.{en,ro}.png Microsoft Store 2:3 poster  720x1080  (PNG, no alpha)
//   microsoft-boxart-1080.{en,ro}.png  Microsoft Store 1:1 box art   1080x1080 (PNG, no alpha)
//   apple-icon-1024.png              App Store icon                  1024x1024 (PNG, no alpha)
//   svg/<name>.svg                   the same art as vector source (edit these)
//
// How the raster is produced, with NO dependencies added:
//   * the art is authored as SVG using the brand mark (brand/dist/logo/vatra-mark-dark.svg);
//   * @playwright/test (already a dev dependency, with a cached Chromium) renders the SVG
//     inline at the exact pixel size, so the embedded Inter Tight/Inter webfonts apply;
//   * the screenshot's alpha channel is then stripped by a tiny pure-Node PNG
//     decoder/encoder (colour type 2, RGB) so the stores that forbid transparency get it.
//   If Playwright/Chromium is unavailable, the SVGs are still written and the exact
//   rasterise command is printed (see the fallback note at the bottom).
//
// The brand mark is the source of truth: change brand/scripts/mark.mjs and re-run
// `node brand/scripts/export.mjs`, never this file's geometry.

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));

// Synchronous stdout so the final lines survive a hard exit (Playwright keeps the
// event loop alive, so a process.exit(0) is needed — but it truncates async stdout).
const log = (s = "") => writeSync(1, `${s}\n`);
const repoRoot = join(here, "..", "..");
const logoDir = join(repoRoot, "brand", "dist", "logo");
const fontInterTight = join(
  repoRoot,
  "node_modules/@fontsource-variable/inter-tight/files/inter-tight-latin-ext-wght-normal.woff2",
);
const fontInter = join(
  repoRoot,
  "node_modules/@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2",
);
const outDir = join(here, "..", "graphics");
const svgDir = join(outDir, "svg");

// ---- brand palette (from brand/dist/css/vatra-theme.css + the app icon) -------------
const HEARTH = "#1d140f"; // dark background
const FG = "#f5ede4"; // warm off-white (foreground on the hearth)
const MUTED = "#c3ad98"; // warm muted (taglines)
const EMBER = "#ec7b38"; // brand ember accent

// ---- the mark -----------------------------------------------------------------------
const markInner = (() => {
  const src = readFileSync(join(logoDir, "vatra-mark-dark.svg"), "utf8");
  // inner content of the <svg ...> element (the <g> with the house, flame and smoke)
  return src.slice(src.indexOf(">") + 1, src.lastIndexOf("</svg>"));
})();

/** A nested mark svg centred in a (cx, cy) box of side `size`. */
function mark(cx, cy, size) {
  const x = (cx - size / 2).toFixed(2);
  const y = (cy - size / 2).toFixed(2);
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 48 48">${markInner}</svg>`;
}

const FONT_STACK = "'Inter Tight','Inter','Segoe UI',system-ui,sans-serif";
const UI_STACK = "'Inter','Inter Tight','Segoe UI',system-ui,sans-serif";

function text(x, y, str, { size, fill = FG, weight = 700, anchor = "middle", family = FONT_STACK, tracking = -0.02 } = {}) {
  const ls = (tracking * size).toFixed(2);
  return `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" letter-spacing="${ls}" fill="${fill}" text-anchor="${anchor}">${str}</text>`;
}

function canvas(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="${HEARTH}"/>
${body}
</svg>`;
}

// ---- the five assets ----------------------------------------------------------------

function playIcon() {
  return canvas(512, 512, mark(256, 256, 330));
}

function appleIcon() {
  return canvas(1024, 1024, mark(512, 512, 600));
}

function microsoftLogo() {
  return canvas(300, 300, mark(150, 150, 188));
}

function featureGraphic(locale) {
  const tagline =
    locale === "ro"
      ? "Lumini, scene și notificările casei — din propriul tău hub"
      : "Lights, scenes and house notifications — from your own hub";
  const word = locale === "ro" ? "casă și mașini" : "home & machines";
  const body = [
    mark(190, 250, 220),
    text(560, 232, "Vatra", { size: 96, anchor: "start", tracking: -0.045 }),
    text(562, 288, word, { size: 34, fill: EMBER, weight: 600, anchor: "start", tracking: 0 }),
    text(562, 336, tagline, { size: 26, fill: MUTED, weight: 400, anchor: "start", family: UI_STACK, tracking: 0 }),
  ].join("\n");
  // a thin ember rule under the wordmark
  const rule = `<rect x="562" y="256" width="120" height="4" rx="2" fill="${EMBER}" opacity="0.9"/>`;
  return canvas(1024, 500, body + "\n" + rule);
}

function microsoftPoster(locale) {
  const isRo = locale === "ro";
  const tagline = isRo ? "casă și mașini" : "home & machines";
  const bullets = isRo
    ? ["Lumini, camere și scene", "Notificările casei cu butoane de acțiune", "Moduri și efecte ambilight", "Aprobi dispozitive noi din bară"]
    : ["Lights, rooms and scenes", "House notifications with action buttons", "Ambilight modes and live effects", "Approve new devices from the tray"];
  const parts = [mark(360, 300, 300)];
  parts.push(text(360, 610, "Vatra", { size: 130, tracking: -0.045 }));
  parts.push(text(360, 668, tagline, { size: 40, fill: EMBER, weight: 600 }));
  parts.push(`<rect x="300" y="726" width="120" height="4" rx="2" fill="${EMBER}" opacity="0.9"/>`);
  let y = 812;
  for (const b of bullets) {
    parts.push(`<circle cx="150" cy="${y - 8}" r="7" fill="${EMBER}"/>`);
    parts.push(text(184, y, b, { size: 30, fill: FG, weight: 500, anchor: "start", family: UI_STACK, tracking: 0 }));
    y += 62;
  }
  return canvas(720, 1080, parts.join("\n"));
}

// Partner Center asks for a 1:1 1080x1080 box art on the EXE/Win32 submission.
// Deliberately sparse: the mark, the wordmark and one line — box art is shown small.
function microsoftBoxArt(locale) {
  const isRo = locale === "ro";
  const tagline = isRo ? "casă și mașini" : "home & machines";
  const line = isRo
    ? "Lumini, scene și notificările casei"
    : "Lights, scenes and house notifications";
  const parts = [
    mark(540, 396, 400),
    text(540, 700, "Vatra", { size: 150, tracking: -0.045 }),
    text(540, 768, tagline, { size: 46, fill: EMBER, weight: 600 }),
    `<rect x="480" y="818" width="120" height="5" rx="2.5" fill="${EMBER}" opacity="0.9"/>`,
    text(540, 886, line, { size: 32, fill: MUTED, weight: 400, family: UI_STACK, tracking: 0 }),
  ];
  return canvas(1080, 1080, parts.join("\n"));
}

// Play's Android TV form factor wants a 16:9 1280x720 banner: shown on the TV home row, so the
// mark and the wordmark have to read from across a room.
function tvBanner(locale) {
  const isRo = locale === "ro";
  const tagline = isRo ? "casă și mașini" : "home & machines";
  const line = isRo
    ? "Lumini, scene și notificările casei — din propriul tău hub"
    : "Lights, scenes and house notifications — from your own hub";
  const parts = [
    mark(230, 360, 250),
    text(430, 318, "Vatra", { size: 104, anchor: "start", tracking: -0.045 }),
    text(434, 376, tagline, { size: 36, fill: EMBER, weight: 600, anchor: "start", tracking: 0 }),
    `<rect x="434" y="404" width="110" height="4" rx="2" fill="${EMBER}" opacity="0.9"/>`,
    text(434, 466, line, { size: 28, fill: MUTED, weight: 400, anchor: "start", family: UI_STACK, tracking: 0 }),
  ];
  return canvas(1280, 720, parts.join("\n"));
}

// ---- image encode / decode (pure Node, no deps) -------------------------------------

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}
/** Read the IHDR of a PNG buffer: { width, height, bitDepth, colorType }. */
function pngIhdr(buf) {
  // 8-byte signature, then the IHDR chunk: len(4) "IHDR"(4) data(13)
  const d = 8 + 4 + 4;
  return {
    width: buf.readUInt32BE(d),
    height: buf.readUInt32BE(d + 4),
    bitDepth: buf[d + 8],
    colorType: buf[d + 9],
  };
}
/** Encode an RGB (no alpha) 8-bit PNG. */
function encodePngRgb(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour (RGB), no alpha
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
/** Decode an 8-bit non-interlaced PNG (RGB or RGBA) to {width,height,channels,rgba}. */
function decodePng(buf) {
  let p = 8;
  let width, height, colorType, bitDepth, interlace;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString("ascii", p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    p += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
  if (interlace !== 0) throw new Error("interlaced PNG not supported");
  if (colorType !== 6 && colorType !== 2) throw new Error(`unsupported PNG colour type ${colorType}`);
  const ch = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const out = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const ft = raw[pos++];
    const off = y * stride;
    const prev = off - stride;
    for (let x = 0; x < stride; x++) {
      const rv = raw[pos++];
      const a = x >= ch ? out[off + x - ch] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = x >= ch && y > 0 ? out[prev + x - ch] : 0;
      let v;
      switch (ft) {
        case 0: v = rv; break;
        case 1: v = rv + a; break;
        case 2: v = rv + b; break;
        case 3: v = rv + ((a + b) >> 1); break;
        case 4: {
          const pp = a + b - c;
          const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
          v = rv + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Error(`bad PNG filter type ${ft}`);
      }
      out[off + x] = v & 0xff;
    }
  }
  return { width, height, channels: ch, rgba: out };
}
/** Decode a screenshot PNG and re-encode it as RGB (drops the alpha channel). */
function toRgbPng(pngBuffer) {
  const img = decodePng(pngBuffer);
  const px = img.width * img.height;
  const rgb = Buffer.alloc(px * 3);
  for (let i = 0; i < px; i++) {
    const s = i * img.channels;
    rgb[i * 3] = img.rgba[s];
    rgb[i * 3 + 1] = img.rgba[s + 1];
    rgb[i * 3 + 2] = img.rgba[s + 2];
  }
  return encodePngRgb(img.width, img.height, rgb);
}

// ---- render -------------------------------------------------------------------------

function fontFace(name, path) {
  if (!existsSync(path)) return "";
  const b64 = readFileSync(path).toString("base64");
  return `@font-face{font-family:'${name}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:100 900;font-style:normal;}`;
}

/**
 * Playwright refuses to launch if the browser build it expects is not in the cache,
 * but any cached Chromium can render the SVGs. Return the newest usable executable
 * (full Chromium preferred, headless shell as fallback), or null to use the default.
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

const ASSETS = [
  { name: "play-icon-512", w: 512, h: 512, svg: playIcon() },
  { name: "apple-icon-1024", w: 1024, h: 1024, svg: appleIcon() },
  { name: "microsoft-logo-300", w: 300, h: 300, svg: microsoftLogo() },
  { name: "play-feature-1024x500.en", w: 1024, h: 500, svg: featureGraphic("en") },
  { name: "play-feature-1024x500.ro", w: 1024, h: 500, svg: featureGraphic("ro") },
  { name: "microsoft-poster-720x1080.en", w: 720, h: 1080, svg: microsoftPoster("en") },
  { name: "microsoft-poster-720x1080.ro", w: 720, h: 1080, svg: microsoftPoster("ro") },
  { name: "microsoft-boxart-1080.en", w: 1080, h: 1080, svg: microsoftBoxArt("en") },
  { name: "microsoft-boxart-1080.ro", w: 1080, h: 1080, svg: microsoftBoxArt("ro") },
  { name: "tv-banner-1280x720.en", w: 1280, h: 720, svg: tvBanner("en") },
  { name: "tv-banner-1280x720.ro", w: 1280, h: 720, svg: tvBanner("ro") },
];

async function main() {
  mkdirSync(outDir, { recursive: true });
  mkdirSync(svgDir, { recursive: true });

  // Always write the vector source.
  for (const a of ASSETS) writeFileSync(join(svgDir, `${a.name}.svg`), a.svg + "\n", "utf8");
  log(`wrote ${ASSETS.length} SVG source file(s) to ${svgDir}`);

  let chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch {
    chromium = undefined;
  }
  if (!chromium) {
    log("\nPlaywright is not available — SKIPPED rasterisation.");
    printFallback();
    return;
  }

  const css = `
    html,body{margin:0;padding:0;background:${HEARTH};overflow:hidden}
    svg{display:block}
    ${fontFace("Inter Tight", fontInterTight)}
    ${fontFace("Inter", fontInter)}
  `;

  let browser;
  try {
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch(executablePath ? { executablePath } : {});
  } catch (e) {
    log(`\nChromium could not launch (${e.message.split("\n")[0]}) — SKIPPED rasterisation.`);
    printFallback();
    return;
  }

  try {
    for (const a of ASSETS) {
      const page = await browser.newPage({
        viewport: { width: a.w, height: a.h },
        deviceScaleFactor: 1,
      });
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${a.svg}</body></html>`;
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      const shot = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: a.w, height: a.h } });
      await page.close();
      const rgb = toRgbPng(shot);
      const outPath = join(outDir, `${a.name}.png`);
      writeFileSync(outPath, rgb);
      // Self-check: read the header back and prove the dimensions and colour type.
      const back = readFileSync(outPath);
      const ihdr = pngIhdr(back);
      const ok = ihdr.width === a.w && ihdr.height === a.h && ihdr.colorType === 2 && ihdr.bitDepth === 8;
      log(
        `  ${a.name}.png  ${ihdr.width}x${ihdr.height} ${rgb.length}B  colourType=${ihdr.colorType} depth=${ihdr.bitDepth}  ${ok ? "OK" : "MISMATCH"}`,
      );
      if (!ok) throw new Error(`${a.name}: header self-check failed ${JSON.stringify(ihdr)}`);
    }
  } finally {
    // best-effort close; the cached Chromium build may not answer, so do not await it
    browser.close().catch(() => {});
  }
  log(`\nDONE — ${ASSETS.length} SVG + PNG asset(s) in ${outDir}`);
  process.exit(0);
}

function printFallback() {
  log(
    [
      "",
      "Rasterise the SVGs with any SVG renderer you already have, e.g.:",
      "  # librsvg",
      "  rsvg-convert -w <W> -h <H> store/graphics/svg/<name>.svg -o store/graphics/<name>.png",
      "  # ImageMagick",
      "  magick -background '#1d140f' store/graphics/svg/<name>.svg store/graphics/<name>.png",
      "  # then strip alpha if the store forbids it (Play icon / Apple): the PNG must be RGB, not RGBA",
      "",
      "Or install Playwright's browser once (it is already a dev dependency):",
      "  pnpm exec playwright install chromium",
    ].join("\n"),
  );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
      writeSync(2, `${(e && e.stack) || e}\n`);
    process.exit(1);
  });
