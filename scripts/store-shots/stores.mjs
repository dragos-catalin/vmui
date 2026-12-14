// Shared store-screenshot catalogue: per-store pixel targets, filename conventions and
// capture surface. Imported by capture.mjs (what to render) and check.mjs (what the store
// demands). Keep in sync with scripts/store-shots/README.md — the README is the human view.
//
// `surface`:
//   "web"       capturable by the cloud browser runner (Playwright in vmui-e2e-runner) or a
//               local dev server: viewport × deviceScaleFactor === canvas exactly.
//   "emulator"  Android — needs an Android emulator (devcloud pool DC-052, NOT yet provisioned)
//               or a real device: adb screencap.
//   "simulator" iOS/watchOS — needs Xcode Simulator on Apple silicon (devcloud vmui-mac is
//               SUSPENDED): xcrun simctl io booted screenshot.
//   "asset"     a graphic produced by brand tooling (feature graphic, poster, banner), never a
//               live capture — listed here so check.mjs can validate a dropped-in file.
//
// Google Play forbids marketing overlays on Wear screenshots, and App Store review treats a
// framed/annotated shot as the app UI, so captures here are RAW device/viewport pixels: no
// caption plate. Framing (if a store allows it) is a separate step (codai brand/templates/
// store-frame.mjs).

/** @typedef {{ dir: string, surface: "web"|"emulator"|"simulator"|"asset", store: string,
 *            viewport?: {width:number,height:number}, deviceScaleFactor?: number,
 *            canvas: {width:number,height:number}, accepts?: {width:number,height:number}[],
 *            format: "png"|"jpg",
 *            minCount: number, maxCount: number, note: string }} StoreSpec */
// `accepts` lists further pixel sizes the store also takes for that slot. Apple accepts more than
// one size per display class (a 6.9" set may be 1320×2868 or 1290×2796; the 13" iPad is 2064×2752
// or 2048×2732; the watch is 416×496, 396×484 or 422×514 depending on the case size), and which
// one a capture produces is a property of the runtime — so `canvas` names the reference size and
// `accepts` keeps a real capture from being reported as a gap.

/** @type {Record<string, StoreSpec>} */
export const STORES = {
  // ---------------------------------------------------------------- Google Play --
  "play-phone": {
    store: "google-play",
    dir: "play/phone",
    surface: "web",
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 3,
    canvas: { width: 1080, height: 1920 },
    format: "png",
    minCount: 2,
    maxCount: 8,
    note: "portrait 9:16, min side 320px / max 3840px, 24-bit PNG or JPEG, no alpha",
  },
  "play-tablet-7": {
    store: "google-play",
    dir: "play/tablet-7",
    surface: "web",
    viewport: { width: 960, height: 540 },
    deviceScaleFactor: 2,
    canvas: { width: 1920, height: 1080 },
    format: "png",
    minCount: 1,
    maxCount: 8,
    note: '7" tablet, landscape 16:9',
  },
  "play-tablet-10": {
    store: "google-play",
    dir: "play/tablet-10",
    surface: "web",
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2,
    canvas: { width: 2560, height: 1440 },
    format: "png",
    minCount: 1,
    maxCount: 8,
    note: '10" tablet, landscape 16:9',
  },
  "play-tv": {
    store: "google-play",
    dir: "play/tv",
    surface: "web",
    viewport: { width: 960, height: 540 },
    deviceScaleFactor: 2,
    canvas: { width: 1920, height: 1080 },
    format: "png",
    minCount: 1,
    maxCount: 8,
    note: "Android TV / leanback 1080p landscape",
  },
  "play-tv-banner": {
    store: "google-play",
    dir: "play/tv-banner",
    surface: "asset",
    canvas: { width: 1280, height: 720 },
    format: "png",
    minCount: 1,
    maxCount: 1,
    note: "Android TV banner 1280×720 (xhdpi), graphic — produced by brand tooling, not a capture",
  },
  "play-feature-graphic": {
    store: "google-play",
    dir: "play/feature-graphic",
    surface: "asset",
    canvas: { width: 1024, height: 500 },
    format: "png",
    minCount: 1,
    maxCount: 1,
    note: "required Play feature graphic 1024×500 PNG/JPEG, no alpha",
  },
  "play-wear": {
    store: "google-play",
    dir: "play/wear",
    surface: "emulator",
    canvas: { width: 454, height: 454 },
    format: "png",
    minCount: 1,
    maxCount: 8,
    note: "Wear OS round 454×454; RAW device capture only — Play forbids overlays, never frame these",
  },

  // ---------------------------------------------------------------- Apple App Store --
  "appstore-iphone-69": {
    store: "app-store",
    dir: "app-store/iphone-6.9",
    surface: "simulator",
    canvas: { width: 1290, height: 2796 },
    accepts: [{ width: 1320, height: 2868 }],
    format: "png",
    minCount: 1,
    maxCount: 10,
    note: 'iPhone 6.9" portrait, 1290×2796 or 1320×2868; Xcode Simulator (apps/ios/scripts/screenshots.sh produces 1320×2868)',
  },
  "appstore-iphone-65": {
    store: "app-store",
    dir: "app-store/iphone-6.5",
    surface: "simulator",
    canvas: { width: 1242, height: 2688 },
    format: "png",
    minCount: 0,
    maxCount: 10,
    note: 'legacy iPhone 6.5"; only required if 6.9" set is not used',
  },
  "appstore-ipad-129": {
    store: "app-store",
    dir: "app-store/ipad-12.9",
    surface: "simulator",
    canvas: { width: 2048, height: 2732 },
    accepts: [{ width: 2064, height: 2752 }],
    format: "png",
    minCount: 0,
    maxCount: 10,
    note: 'iPad 13" portrait, 2048×2732 or 2064×2752; required only if the app ships an iPad build',
  },
  "appstore-watch": {
    store: "app-store",
    dir: "app-store/watch",
    surface: "simulator",
    canvas: { width: 416, height: 496 },
    accepts: [{ width: 396, height: 484 }, { width: 422, height: 514 }],
    format: "png",
    minCount: 0,
    maxCount: 10,
    note: "Apple Watch — 416×496 (46 mm), 396×484 (45 mm) or 422×514 (Ultra); required only for the watchOS target",
  },

  // ---------------------------------------------------------------- Microsoft Store --
  "ms-store": {
    store: "microsoft-store",
    dir: "microsoft/screenshots",
    surface: "web",
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    canvas: { width: 1920, height: 1080 },
    format: "png",
    minCount: 4,
    maxCount: 10,
    note: "1366×768 or larger PNG (1920×1080 recommended), 4-10 images",
  },
  "ms-poster": {
    store: "microsoft-store",
    dir: "microsoft/poster",
    surface: "asset",
    canvas: { width: 720, height: 1080 },
    format: "png",
    minCount: 1,
    maxCount: 1,
    note: "2:3 poster art 720×1080 (and the 1:1 1080×1080 box art) — brand tooling",
  },
};

/** Stores that shipped surfaces cannot be captured in the cloud browser at all. */
export const NEEDS_EMULATOR = new Set(["emulator", "simulator"]);

export function storeNames() {
  return Object.keys(STORES);
}

/** Resolve a store key, with a clear error listing the valid ones. */
export function store(key) {
  const s = STORES[key];
  if (!s) {
    throw new Error(`unknown store "${key}" — one of: ${storeNames().join(", ")}`);
  }
  return s;
}

/** Exact pixel size a live capture of `spec` produces (viewport × deviceScaleFactor). */
export function captureCanvas(spec) {
  if (!spec.viewport || !spec.deviceScaleFactor) return null;
  return {
    width: spec.viewport.width * spec.deviceScaleFactor,
    height: spec.viewport.height * spec.deviceScaleFactor,
  };
}

/** kebab-case slug for a route path (matches tests/e2e/routes.ts routeSlug). */
export function routeSlug(path) {
  if (path === "/") return "root";
  if (path.startsWith("/display?k=")) return "display-paired";
  return path.replace(/^\//, "").replace(/[^a-zA-Z0-9-]+/g, "_");
}

/**
 * Filename convention: <out>/<dir>/<locale>/<NN>-<slug>-<theme>.png
 * Sequential NN keeps the store listing order; slug makes it greppable.
 */
export function shotFile(spec, { out, locale, theme }, index, path) {
  const nn = String(index + 1).padStart(2, "0");
  const ext = spec.format === "jpg" ? "jpg" : "png";
  return `${out}/${spec.dir}/${locale}/${nn}-${routeSlug(path)}-${theme}.${ext}`.replaceAll("\\", "/");
}
