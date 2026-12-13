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
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PLAY_PACKAGE = "ro.vatra.home";
const PLAY_URL = `https://play.google.com/store/apps/details?id=${encodeURIComponent(PLAY_PACKAGE)}`;
// The Play listing title is "Vatra — home & machines"; the app name is the live marker.
const PLAY_NAME_MARKER = "Vatra";

const APPLE_BUNDLE_ID = "ro.vatra.app";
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

// A desktop User-Agent: the Play page serves a redirect/consent wall to a bot-like UA.
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_WATCH_INTERVAL_MIN = 30;
const DEFAULT_WATCH_TOTAL_MIN = 720; // 12 h bound so --watch never runs forever

const HELP = `watch-vatra-submissions — check Vatra's store presence + legal URLs (no credentials)

usage:
  node scripts/ops/watch-vatra-submissions.mjs [--json] [--watch <min>] [--duration <min>] [--timeout <ms>]

options:
  --json             emit a single JSON report instead of human-readable lines
  --watch <min>      re-probe every <min> minutes (0 = a single pass)
  --duration <min>   total bound for the watch loop (default ${DEFAULT_WATCH_TOTAL_MIN})
  --timeout <ms>     per-request timeout (default ${DEFAULT_TIMEOUT_MS})
  --help, -h         this text

exit: 0 = every probe answered (NOT_LIVE is not an error) · 1 = a probe got no answer · 2 = bad usage

What it cannot see: the review queues inside Play Console / App Store Connect / Partner Center
(they need a signed-in session). See docs/runbooks/store-status-checks.md.`;

function parseArgs(argv) {
  const o = {
    json: false,
    help: false,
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
  return buildReport({ play, apple, legal, formFactors: readFormFactors() });
}

/**
 * Assemble a report from its parts and attach the exit verdict. Pure (only `checkedAt` is
 * non-deterministic), so the shape — including the `formFactors` key — is unit-testable without
 * the network. The form-factor section is informational: it never moves the exit code.
 */
export function buildReport({ play, apple, legal, formFactors }) {
  const report = { checkedAt: new Date().toISOString(), play, apple, legal, formFactors };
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

/** Read + summarise the hand-maintained state file. Never throws: a missing file reads as absent. */
export function readFormFactors(path = FORM_FACTORS_PATH) {
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    raw = null; // missing / unreadable / malformed is not an error — reported as "unknown"
  }
  return buildFormFactors(raw);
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

  const legalOk = r.legal.filter((l) => l.reachable && l.attempts.some((a) => a.ok)).length;
  const ffPending = r.formFactors?.present ? r.formFactors.pending.length : "unknown";
  console.log(
    `Summary: google-play=${p.verdict} · apple=${r.apple.map((a) => `${a.country}:${a.verdict}`).join(",")} · ` +
      `legal ${legalOk}/${r.legal.length} serving 2xx · form-factors pending=${ffPending} · exit=${r.exit.code}`,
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
