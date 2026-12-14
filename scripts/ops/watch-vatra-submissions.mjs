#!/usr/bin/env node
// Watch Vatra's store submissions and public legal URLs with NO credentials.
//
// What it can see (public, unauthenticated):
//   • Google Play  — the PUBLIC listing page for the Android package. A 404 (or a 200 page
//                    that does not carry the app name) means the app is not listed yet; a
//                    200 page carrying the app name means it is live.
//   • Apple        — the public iTunes Lookup API by bundle id. resultCount 0 = not live yet.
//   • Legal URLs   — a plain HTTP probe (GET, redirects followed) of the /privacy, /legal and
//                    /account/delete pages. A Cloud Run cold start can 503 the FIRST hit, so
//                    every URL is probed twice and BOTH statuses are printed.
//
// What it CANNOT see: the review/approval queue inside Play Console, App Store Connect or
// Partner Center — those need a signed-in session (see docs/runbooks/store-status-checks.md).
//   It also checks, WITHOUT the network, that the graphics each form factor's listing needs are
//   present in the repo with usable dimensions (see the "Form factor assets" block).
//
// usage:
//   node scripts/ops/watch-vatra-submissions.mjs                 # one pass, human output
//   node scripts/ops/watch-vatra-submissions.mjs --json          # one pass, JSON
//   node scripts/ops/watch-vatra-submissions.mjs --watch <min>   # re-probe every <min> minutes
//   node scripts/ops/watch-vatra-submissions.mjs --watch 30 --duration 120   # bound the loop
//   node scripts/ops/watch-vatra-submissions.mjs --timeout 30000 # per-request timeout (ms)
//
// exit: 0 = every probe got an answer (a NOT_LIVE store listing is NOT an error)
//       1 = at least one probe failed to get any answer (transport error)
//       2 = bad usage
import process from "node:process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PLAY_PACKAGE = "ro.vatra.home";
const PLAY_URL = `https://play.google.com/store/apps/details?id=${encodeURIComponent(PLAY_PACKAGE)}`;
// The Play listing title is "Vatra — home & machines"; the app name is the live marker.
const PLAY_NAME_MARKER = "Vatra";

const APPLE_BUNDLE_ID = "ro.vatra.home";
const APPLE_COUNTRIES = ["us", "ro"];

const LEGAL_URLS = [
  { name: "demo /privacy", url: "https://vatra-demo-oouyuce4fq-lm.a.run.app/privacy" },
  { name: "demo /legal", url: "https://vatra-demo-oouyuce4fq-lm.a.run.app/legal" },
  { name: "demo /account/delete", url: "https://vatra-demo-oouyuce4fq-lm.a.run.app/account/delete" },
  { name: "product /privacy", url: "https://vatra.dragoscatalin.ro/privacy" },
];

// The one place the per-form-factor state (artifact, versionCode, pending blocker) is written
// down: apps/android/store/form-factors.json, committed and HAND-maintained by whoever completes
// a store step. The probe only READS it (a missing file is not an error — printed as "unknown").
const FORM_FACTORS_PATH = new URL("../../apps/android/store/form-factors.json", import.meta.url);
const FORM_FACTORS_DISPLAY = "apps/android/store/form-factors.json";

// ---------------------------------------------------------------------------------------------
// Repo-side asset check (no network, no dependencies).
//
// The listing gap that cost hours: the Android TV form factor was blocked on screenshots that
// could have been verified locally. This block proves, from files alone, that the graphics a
// form factor's listing needs EXIST and are USABLE — Play's per-factor pixel rules, read from the
// PNG IHDR (like store/scripts/make-store-graphics.mjs, not by importing it), plus MD5 uniqueness.
// It is informational like the form-factor summary: it NEVER changes the exit code.
// ---------------------------------------------------------------------------------------------

// The repo root, resolved from this file (scripts/ops/… -> ../../).
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const GRAPHICS_DIR = "store/graphics";

// Play's per-form-factor image rules, expressed as a predicate over the IHDR (width, height).
// A rule returns `null` when the image is acceptable, or a short reason string when it is not.
const ASSET_RULES = {
  // Phone and Wear OS screenshots: square (1:1) or 16:9 (either orientation), every side 320–3840.
  "phone-wear": {
    label: "square or 16:9, each side 320–3840",
    check(w, h) {
      if (w < 320 || w > 3840 || h < 320 || h > 3840) return `side out of 320–3840 (${w}×${h})`;
      const ratio = Math.max(w, h) / Math.min(w, h);
      const near = (a, b) => Math.abs(a - b) <= 0.02;
      if (!near(ratio, 1) && !near(ratio, 16 / 9)) return `not square or 16:9 (${w}×${h})`;
      return null;
    },
  },
  // Wear OS screenshots: exactly square (1:1), every side 384–3840, and — Play's own wording —
  // "PNG or JPEG with no transparency". The watch hands out RGBA frames, so the alpha channel is
  // the trap: flatten them onto the app background before uploading.
  "wear-screenshot": {
    label: "square 1:1, 384–3840, no transparency",
    check(w, h, head) {
      if (w !== h) return `not square (${w}×${h})`;
      if (w < 384 || w > 3840) return `side out of 384–3840 (${w}×${h})`;
      if (head && (head.colourType === 4 || head.colourType === 6)) {
        return `has an alpha channel (colour type ${head.colourType}) — Play wants no transparency`;
      }
      return null;
    },
  },
  // Android TV screenshots: landscape 16:9, at least 1366×768.
  "tv-screenshot": {
    label: "landscape 16:9, ≥1366×768",
    check(w, h) {
      if (w < 1366 || h < 768) return `below 1366×768 (${w}×${h})`;
      if (!(w > h) || Math.abs(w / h - 16 / 9) > 0.02) return `not landscape 16:9 (${w}×${h})`;
      return null;
    },
  },
  // The Android TV banner is shown on the TV home row: exactly 1280×720.
  "tv-banner": {
    label: "exactly 1280×720",
    check(w, h) {
      return w === 1280 && h === 720 ? null : `not exactly 1280×720 (${w}×${h})`;
    },
  },
};

// What each form factor's listing needs, and the rule each graphic must satisfy. `glob` is a
// repo-relative, brace-expandable pattern; `need` is the minimum number the listing requires
// (Play phone 2–8, Wear 1–8, TV 1–8, one banner). A form-factors.json entry that declares a
// `screenshots`/`graphics` list overrides these per group (a declared pattern joins the group
// whose default glob accepts its filename), so the committed declaration stays the source of truth.
const FORM_FACTOR_ASSETS = {
  phone: {
    platform: "Google Play · phone/tablet",
    groups: [{ kind: "screenshots", rule: "phone-wear", need: 2, glob: `${GRAPHICS_DIR}/phone-*.png` }],
  },
  wear: {
    platform: "Google Play · Wear OS",
    groups: [{ kind: "screenshots", rule: "wear-screenshot", need: 1, glob: `${GRAPHICS_DIR}/wear-*.png` }],
  },
  tv: {
    platform: "Google Play · Android TV",
    groups: [
      { kind: "screenshots", rule: "tv-screenshot", need: 1, glob: `${GRAPHICS_DIR}/androidtv-*.png` },
      { kind: "banner", rule: "tv-banner", need: 1, glob: `${GRAPHICS_DIR}/tv-banner-1280x720.*.png` },
    ],
  },
};

// The result for a factor with no asset rules at all (also the default of `formFactorAssets`).
const EMPTY_ASSETS = Object.freeze({ present: false, factors: [], okCount: 0, missing: [], invalid: [] });

/** Turn a simple glob (only `*` and `?` are special) into an anchored RegExp. */
function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

/** Expand the first `{a,b}` group in a pattern, recursively (e.g. `x-{1,2}.png` -> [x-1.png, x-2.png]). */
function expandBraces(pattern) {
  const open = pattern.indexOf("{");
  if (open === -1) return [pattern];
  const close = pattern.indexOf("}", open);
  if (close === -1) return [pattern];
  const before = pattern.slice(0, open);
  const after = pattern.slice(close + 1);
  const out = [];
  for (const opt of pattern.slice(open + 1, close).split(",")) {
    for (const p of expandBraces(before + opt + after)) out.push(p);
  }
  return out;
}

/**
 * Extract the repo-relative `*.png` patterns a form-factors.json entry declares. Accepts an array
 * of paths/globs, a nested object of groups, or the free-text note form the file uses today (e.g.
 * tv.screenshots = "store/graphics/androidtv-{…}.png + store/graphics/tv-banner-1280x720.{en,ro}.png,
 * captured on …"): only the path tokens ending in a brace-honouring `.png` survive; prose is dropped.
 */
export function parseDeclaredPatterns(value) {
  const raw = [];
  const push = (s) => {
    if (typeof s === "string" && s.trim()) raw.push(s.trim());
  };
  if (Array.isArray(value)) {
    value.forEach(push);
  } else if (typeof value === "string") {
    for (const m of value.matchAll(/[A-Za-z0-9_./{},\-]*\.png/g)) push(m[0]);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) parseDeclaredPatterns(v).forEach(push);
  }
  const out = [];
  for (const p of raw) {
    for (const e of expandBraces(p)) {
      if (e.includes("/") && e.toLowerCase().endsWith(".png")) out.push(e);
    }
  }
  return out;
}

/** Read {width,height} from a PNG's IHDR (offset 16/20), or a reason when it is not a PNG. */
function readPngHeader(buf) {
  if (!(buf.length >= 24)) return { ok: false, reason: "too short for a PNG header" };
  if (buf.toString("hex", 0, 8) !== "89504e470d0a1a0a") return { ok: false, reason: "not a PNG (bad signature)" };
  // byte 25 of the IHDR is the colour type: 0 grey, 2 RGB, 3 palette, 4 grey+alpha, 6 RGBA.
  return { ok: true, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colourType: buf[25] };
}

const defaultFs = {
  list(dir) {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
  read(file) {
    return readFileSync(file);
  },
};

/** Evaluate one asset group (a set of patterns + a rule) against the filesystem. */
function evaluateGroup(group, patterns, fs, root) {
  const matched = new Set();
  for (const pattern of patterns) {
    const abs = join(root, pattern);
    const dir = dirname(abs);
    const re = globToRegExp(basename(abs));
    for (const name of fs.list(dir)) {
      if (re.test(name)) matched.add(join(dirname(pattern), name).replaceAll("\\", "/"));
    }
  }

  const md5Seen = new Map();
  const files = [];
  for (const rel of [...matched].sort()) {
    let buf;
    try {
      buf = fs.read(join(root, rel));
    } catch (e) {
      files.push({ file: rel, ok: false, reason: `unreadable (${e?.message ?? e})` });
      continue;
    }
    const head = readPngHeader(buf);
    if (!head.ok) {
      files.push({ file: rel, ok: false, reason: head.reason });
      continue;
    }
    const md5 = createHash("md5").update(buf).digest("hex");
    let reason = ASSET_RULES[group.rule].check(head.width, head.height, head);
    if (!reason && md5Seen.has(md5)) reason = `duplicate of ${md5Seen.get(md5)}`;
    if (!reason) md5Seen.set(md5, rel);
    files.push({
      file: rel,
      ok: !reason,
      reason: reason ?? null,
      width: head.width,
      height: head.height,
      colourType: head.colourType,
      md5,
    });
  }

  const found = files.length;
  const ok = files.filter((f) => f.ok).length;
  const need = group.need ?? 1;
  let status;
  if (found < need) status = "missing";
  else if (ok < found) status = "invalid";
  else status = "ok";
  return {
    kind: group.kind,
    rule: group.rule,
    ruleLabel: ASSET_RULES[group.rule].label,
    patterns,
    found,
    ok,
    need,
    status,
    files,
  };
}

/** Evaluate every group of one factor, honouring its declared patterns, and render its one line. */
function evaluateFactor(id, spec, entry, fs, root) {
  const declared = parseDeclaredPatterns(entry.screenshots ?? entry.graphics);
  const groups = spec.groups.map((g) => {
    const testRe = globToRegExp(basename(g.glob));
    const declaredHere = declared.filter((p) => testRe.test(basename(p)));
    return evaluateGroup(g, declaredHere.length ? declaredHere : [g.glob], fs, root);
  });
  const segments = groups.map((g) => `${g.ok}/${Math.max(g.found, g.need)} ${g.kind}`);
  let verdict;
  if (groups.every((g) => g.status === "ok")) verdict = "OK";
  else if (groups.some((g) => g.status === "missing")) verdict = "missing";
  else verdict = "invalid";
  const firstMissing = groups.find((g) => g.status === "missing");
  const line =
    `${id}: ${segments.join(" + ")} ${verdict}` +
    (firstMissing ? ` (${firstMissing.patterns.join(", ")})` : "");
  return { id, platform: spec.platform, status: verdict.toLowerCase(), groups, line };
}

/**
 * Build the repo-side asset report from the parsed form-factors state. Pure over an injected
 * filesystem (`{ list, read }`, rooted at `root`) so every case is unit-testable without the disk.
 * Only factors that the state file declares AND that have asset rules are checked; a factor is
 * never an error — a gap is reported, and the exit code is untouched.
 */
export function buildFormFactorAssets(raw, { root = REPO_ROOT, fs = defaultFs } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...EMPTY_ASSETS };
  const factors = [];
  for (const [id, entry] of Object.entries(raw)) {
    const spec = FORM_FACTOR_ASSETS[id];
    if (!spec) continue; // a factor with no known asset rules is not checked
    const e = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    factors.push(evaluateFactor(id, spec, e, fs, root));
  }
  return {
    present: true,
    factors,
    okCount: factors.filter((f) => f.status === "ok").length,
    missing: factors.filter((f) => f.status === "missing"),
    invalid: factors.filter((f) => f.status === "invalid"),
  };
}

/**
 * The exit code for `--assets-only`: 1 the moment ANY declared form factor has missing or invalid
 * graphics, 0 when they are all usable. An absent report (no form-factors file) is not an error —
 * there is simply nothing to gate. Pure, so the CI decision is unit-tested instead of trusted.
 */
export function assetsOnlyExit(assets) {
  if (!assets?.present) return 0;
  return assets.factors.some((f) => f.status !== "ok") ? 1 : 0;
}

// A desktop User-Agent: the Play page serves a redirect/consent wall to a bot-like UA.
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_WATCH_INTERVAL_MIN = 30;
const DEFAULT_WATCH_TOTAL_MIN = 720; // 12 h bound so --watch never runs forever

const HELP = `watch-vatra-submissions — check Vatra's store presence + legal URLs (no credentials)

usage:
  node scripts/ops/watch-vatra-submissions.mjs [--json] [--assets-only] [--watch <min>] [--duration <min>] [--timeout <ms>]

options:
  --json             emit a single JSON report instead of human-readable lines
  --assets-only      check only the repo-side form-factor graphics (no network, deterministic)
  --watch <min>      re-probe every <min> minutes (0 = a single pass)
  --duration <min>   total bound for the watch loop (default ${DEFAULT_WATCH_TOTAL_MIN})
  --timeout <ms>     per-request timeout (default ${DEFAULT_TIMEOUT_MS})
  --help, -h         this text

exit: 0 = every probe answered (NOT_LIVE is not an error) · 1 = a probe got no answer · 2 = bad usage

It also checks, offline, that each form-factor listing's graphics exist in the repo with usable
dimensions (the "Form factor assets" block: PNG IHDR size vs Play's per-form-factor rules + MD5
uniqueness). That block, like the form-factor summary, never changes the exit code.

What it cannot see: the review queues inside Play Console / App Store Connect / Partner Center
(they need a signed-in session). See docs/runbooks/store-status-checks.md.`;

function parseArgs(argv) {
  const o = {
    json: false,
    help: false,
    assetsOnly: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    watchMin: null,
    durationMin: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v == null) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case "--json":
        o.json = true;
        break;
      case "--assets-only":
        o.assetsOnly = true;
        break;
      case "--help":
      case "-h":
        o.help = true;
        break;
      case "--watch":
        o.watchMin = Number(val());
        break;
      case "--duration":
        o.durationMin = Number(val());
        break;
      case "--timeout":
        o.timeoutMs = Number(val());
        break;
      default:
        throw new Error(`unknown option "${a}" (see --help)`);
    }
  }
  if (o.watchMin != null && !(Number.isFinite(o.watchMin) && o.watchMin >= 0)) {
    throw new Error("--watch expects minutes >= 0");
  }
  if (o.durationMin != null && !(Number.isFinite(o.durationMin) && o.durationMin >= 0)) {
    throw new Error("--duration expects minutes >= 0");
  }
  if (!(Number.isFinite(o.timeoutMs) && o.timeoutMs > 0)) {
    throw new Error("--timeout expects milliseconds > 0");
  }
  return o;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET a URL, following redirects, with a timeout. Throws on a transport error (no response). */
async function httpGet(url, timeoutMs) {
  const res = await fetch(url, {
    method: "GET",
    redirect: "follow",
    headers: {
      "user-agent": DESKTOP_UA,
      accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      "accept-language": "en-US,en;q=0.9,ro;q=0.8",
      "cache-control": "no-cache",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, finalUrl: res.url, text };
}

/** Google Play: public listing page. LIVE only when a 200 page carries the app name. */
async function probePlay(timeoutMs) {
  const base = { id: PLAY_PACKAGE, url: PLAY_URL, status: null, nameFound: false, verdict: null, error: null };
  try {
    const res = await httpGet(PLAY_URL, timeoutMs);
    const nameFound = res.text.includes(PLAY_NAME_MARKER);
    if (res.status === 200) {
      return { ...base, status: res.status, nameFound, verdict: nameFound ? "LIVE" : "NOT_LIVE" };
    }
    if (res.status === 404) {
      // The package is not published yet — expected, printed as NOT_LIVE.
      return { ...base, status: res.status, nameFound, verdict: "NOT_LIVE" };
    }
    // 403 / 429 / 5xx from Google itself — an unexpected answer.
    return { ...base, status: res.status, nameFound, verdict: "ERROR", error: `HTTP ${res.status}`, unexpected: true };
  } catch (e) {
    return { ...base, verdict: "ERROR", error: e?.message ?? String(e), unexpected: true };
  }
}

/** Apple: public iTunes Lookup by bundle id. resultCount 0 = not live yet. */
async function probeApple(country, timeoutMs) {
  const url = `https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(APPLE_BUNDLE_ID)}&country=${country}`;
  const base = { bundleId: APPLE_BUNDLE_ID, country, url, status: null, resultCount: null, trackName: null, version: null, verdict: null, error: null };
  try {
    const res = await httpGet(url, timeoutMs);
    if (!res.ok) {
      return { ...base, status: res.status, verdict: "ERROR", error: `HTTP ${res.status}`, unexpected: true };
    }
    const data = JSON.parse(res.text);
    const count = Number.isFinite(data?.resultCount) ? data.resultCount : 0;
    const first = Array.isArray(data?.results) ? data.results[0] : null;
    const found = count > 0 && first != null;
    return {
      ...base,
      status: res.status,
      resultCount: count,
      trackName: found ? (first.trackName ?? null) : null,
      version: found ? (first.version ?? null) : null,
      verdict: found ? "LIVE" : "NOT_LIVE",
    };
  } catch (e) {
    return { ...base, verdict: "ERROR", error: e?.message ?? String(e), unexpected: true };
  }
}

/** Legal URL: two probes (cold start can 503 the first). Only a full transport failure is unexpected. */
async function probeLegal(target, timeoutMs) {
  const attempts = [];
  let lastError = null;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await httpGet(target.url, timeoutMs);
      attempts.push({ status: res.status, ok: res.ok });
    } catch (e) {
      lastError = e?.message ?? String(e);
      attempts.push({ status: null, ok: false, error: lastError });
    }
    if (i === 0) await sleep(2000); // give a cold Cloud Run instance time to warm
  }
  const reachable = attempts.some((a) => a.status !== null);
  return {
    name: target.name,
    url: target.url,
    attempts,
    reachable,
    error: reachable ? null : lastError,
  };
}

async function probeAll(timeoutMs) {
  const [play, apple, legal] = await Promise.all([
    probePlay(timeoutMs),
    Promise.all(APPLE_COUNTRIES.map((c) => probeApple(c, timeoutMs))),
    Promise.all(LEGAL_URLS.map((t) => probeLegal(t, timeoutMs))),
  ]);
  return buildReport({
    play,
    apple,
    legal,
    formFactors: readFormFactors(),
    formFactorAssets: readFormFactorAssets(),
  });
}

/**
 * Assemble a report from its parts and attach the exit verdict. Pure (only `checkedAt` is
 * non-deterministic), so the shape — including the `formFactors` and `formFactorAssets` keys — is
 * unit-testable without the network. Both form-factor sections are informational: neither moves
 * the exit code.
 */
export function buildReport({ play, apple, legal, formFactors, formFactorAssets = { ...EMPTY_ASSETS } }) {
  const report = { checkedAt: new Date().toISOString(), play, apple, legal, formFactors, formFactorAssets };
  report.exit = computeExit(report);
  return report;
}

/**
 * Build the form-factor summary from the committed state file's parsed JSON.
 * `raw` is the parsed object, or null when the file is missing/unreadable/malformed — a missing
 * file is NOT an error (the report prints "unknown"). An item is "pending" when it carries a
 * non-empty `blocker`; a pending item NEVER changes the exit code (only an unreachable legal URL
 * does; see computeExit).
 */
export function buildFormFactors(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { present: false, items: [], pending: [] };
  }
  const items = [];
  for (const [id, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const blocker = typeof v.blocker === "string" && v.blocker.trim() ? v.blocker.trim() : null;
    items.push({
      id,
      status: typeof v.status === "string" ? v.status : "unknown",
      artifact: v.artifact ?? null,
      versionCode: v.versionCode ?? null,
      blocker,
      pending: blocker != null,
    });
  }
  return { present: true, items, pending: items.filter((it) => it.pending) };
}

/** Parse a JSON file, or null when it is missing/unreadable/malformed (never throws). */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null; // missing / unreadable / malformed is not an error — reported as "unknown"
  }
}

/** Read + summarise the hand-maintained state file. Never throws: a missing file reads as absent. */
export function readFormFactors(path = FORM_FACTORS_PATH) {
  return buildFormFactors(readJson(path));
}

/** Read the state file and check its declared graphics on disk. Never throws. */
export function readFormFactorAssets(path = FORM_FACTORS_PATH, opts) {
  return buildFormFactorAssets(readJson(path), opts);
}

export function computeExit(report) {
  const unexpected = [];
  if (report.play.unexpected) unexpected.push("google-play");
  for (const a of report.apple) if (a.unexpected) unexpected.push(`apple:${a.country}`);
  for (const l of report.legal) if (!l.reachable) unexpected.push(`legal:${l.name}`);
  return { code: unexpected.length ? 1 : 0, unexpected };
}

const pad = (s, n) => String(s).padEnd(n);

function printFormFactors(r) {
  console.log("Form factors");
  const ff = r.formFactors;
  if (!ff || !ff.present) {
    console.log(`  unknown  (${FORM_FACTORS_DISPLAY} not found)`);
  } else {
    for (const it of ff.items) {
      const art = it.artifact ? `${it.artifact}${it.versionCode != null ? ` v${it.versionCode}` : ""}` : "—";
      const flag = it.pending ? "PENDING" : "ok";
      console.log(`  ${pad(it.id, 8)} ${pad(it.status, 11)} ${pad(art, 26)} ${flag}${it.blocker ? ` · ${it.blocker}` : ""}`);
    }
  }
  console.log("");
}

function printFormFactorAssets(r) {
  console.log("Form factor assets");
  const fa = r.formFactorAssets;
  if (!fa || !fa.present || fa.factors.length === 0) {
    console.log(`  unknown  (no asset rules, or ${FORM_FACTORS_DISPLAY} declares no known form factor)`);
  } else {
    for (const f of fa.factors) {
      console.log(`  ${f.line}`);
      for (const g of f.groups) {
        for (const file of g.files) {
          if (!file.ok) console.log(`      ✗ ${file.file}: ${file.reason}`);
        }
      }
    }
    console.log(`  summary: ${fa.okCount}/${fa.factors.length} form factors fully covered · exit unaffected`);
  }
  console.log("");
}

function printText(r) {
  const when = r.checkedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC");
  console.log(`Vatra store submission watch · ${when}`);
  console.log("");

  const p = r.play;
  const pStatus = p.status == null ? "no response" : `status=${p.status}`;
  console.log(`Google Play  (${p.id})`);
  console.log(`  ${pad(p.verdict, 9)} ${pStatus} nameFound=${p.nameFound}${p.error ? ` · ${p.error}` : ""}`);
  console.log(`  ${p.url}`);
  console.log("");

  console.log(`Apple App Store  (${APPLE_BUNDLE_ID})`);
  for (const a of r.apple) {
    const detail =
      a.resultCount != null
        ? `resultCount=${a.resultCount}${a.trackName ? ` "${a.trackName}" v${a.version}` : ""}`
        : `no response${a.error ? ` · ${a.error}` : ""}`;
    console.log(`  ${pad(a.verdict, 9)} country=${a.country} ${detail}`);
  }
  console.log("");

  console.log("Legal URLs");
  for (const l of r.legal) {
    const codes = l.attempts.map((a, i) => `try${i + 1}=${a.status == null ? "ERR" : a.status}`).join(" ");
    console.log(`  ${pad(l.name, 22)} ${pad(codes, 20)} ${l.reachable ? "reachable" : `UNREACHABLE${l.error ? ` · ${l.error}` : ""}`}`);
  }
  console.log("");

  printFormFactors(r);
  printFormFactorAssets(r);

  const legalOk = r.legal.filter((l) => l.reachable && l.attempts.some((a) => a.ok)).length;
  const ffPending = r.formFactors?.present ? r.formFactors.pending.length : "unknown";
  const assets = r.formFactorAssets?.present ? `${r.formFactorAssets.okCount}/${r.formFactorAssets.factors.length}` : "unknown";
  console.log(
    `Summary: google-play=${p.verdict} · apple=${r.apple.map((a) => `${a.country}:${a.verdict}`).join(",")} · ` +
      `legal ${legalOk}/${r.legal.length} serving 2xx · form-factors pending=${ffPending} · assets ${assets} · exit=${r.exit.code}`,
  );
  if (r.exit.unexpected.length) {
    console.log(`Unexpected failures: ${r.exit.unexpected.join(", ")}`);
  }
}

function printJson(r) {
  console.log(JSON.stringify(r, null, 2));
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`watch-vatra-submissions: ${e.message}`);
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }

  const emit = (report) => (opts.json ? printJson(report) : printText(report));

  if (opts.assetsOnly) {
    // Offline and deterministic: only the repo-side graphics check, no network at all.
    const report = { formFactorAssets: readFormFactorAssets() };
    if (opts.json) printJson(report);
    else printFormFactorAssets(report);
    const code = assetsOnlyExit(report.formFactorAssets);
    if (!opts.json) {
      const bad = report.formFactorAssets.factors.filter((f) => f.status !== "ok").length;
      console.log(
        code
          ? `✗ ${bad} declared form factor(s) have missing or invalid assets`
          : "✓ every declared form factor has its assets",
      );
    }
    return code;
  }

  if (opts.watchMin == null) {
    const report = await probeAll(opts.timeoutMs);
    emit(report);
    return report.exit.code;
  }

  const intervalMs = Math.round(opts.watchMin * 60_000);
  const totalMs = Math.round((opts.durationMin ?? DEFAULT_WATCH_TOTAL_MIN) * 60_000);
  const deadline = Date.now() + totalMs;
  let last = null;
  let pass = 0;
  do {
    pass++;
    last = await probeAll(opts.timeoutMs);
    if (opts.json) {
      console.log(JSON.stringify({ pass, ...last }));
    } else {
      console.log(`[watch] pass ${pass} · bound ${Math.round(totalMs / 60_000)} min from start`);
      emit(last);
      console.log("");
    }
    if (intervalMs <= 0 || Date.now() + intervalMs >= deadline) break;
    await sleep(intervalMs);
  } while (Date.now() < deadline);
  return last ? last.exit.code : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(`watch-vatra-submissions: ${e?.stack ?? e}`);
      process.exit(1);
    });
}
