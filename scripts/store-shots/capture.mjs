#!/usr/bin/env node
// Capture store screenshots for Vatra (vmui) from a running instance, using the repo's
// existing Playwright (@playwright/test) — no new dependencies.
//
// It drives the app with the SAME session mechanism the headless audit already uses
// (tests/e2e/ui-audit.spec.ts): a `vmui_session` cookie minted by scripts/e2e-cloud/seed.cjs,
// a `vmui_locale` cookie and a `vmui_appearance` cookie (plus localStorage), and it aborts the
// long-lived SSE streams so a page can reach a settled state.
//
//   node scripts/store-shots/capture.mjs --store play-phone --routes /,/home,/instances \
//        --locales en,ro --themes dark --out store-shots-out [--base http://127.0.0.1:3737]
//
// Auth: --session <id> or --session-file <path>, else PW_SESSION / PW_SESSION_FILE (both are
// exported on the cloud e2e VM), else an anonymous capture (public routes only).
// Base: --base, else PW_BASE_URL, else http://127.0.0.1:3737.
//
// Dry run (lists every file it WOULD write, opens no browser): --dry-run
// Help: --help
//
// Native surfaces (Android/Wear/TV, iOS/watch) are NOT captured here — see stores.mjs `surface`
// and README.md; their specs still expand a plan so an operator sees what is missing.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NEEDS_EMULATOR, captureCanvas, shotFile, store, storeNames, STORES } from "./stores.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HELP = `store-shots · capture — Vatra store screenshots via the repo's Playwright

usage:
  node scripts/store-shots/capture.mjs --store <name> --routes <a,b> [options]

required:
  --store <name>        one of: ${storeNames().join(", ")}
  --routes <a,b,c>      route paths to capture (e.g. /,/home,/instances)

options:
  --locales <en,ro>     default en
  --themes <dark,light> default dark
  --out <dir>           output root (default store-shots-out)
  --base <url>          running instance (default $PW_BASE_URL or http://127.0.0.1:3737)
  --session <id>        vmui_session id (default $PW_SESSION)
  --session-file <path> file holding the session id (default $PW_SESSION_FILE)
  --settle <ms>         wait after load for charts/animations (default 1500)
  --timeout <ms>        navigation timeout (default 30000)
  --viewport WxH        override the store's logical viewport (repeatable, comma-separated)
  --dsf <n>             override deviceScaleFactor
  --full-page           capture the whole page (may change height — only for internal review)
  --dry-run             print the plan, open no browser
  --help                this text

output: <out>/<dir>/<locale>/<NN>-<slug>-<theme>.png  (see stores.mjs shotFile)`;

// ---------------------------------------------------------------- args --
function parse(argv) {
  const o = { locales: ["en"], themes: ["dark"], out: "store-shots-out", settle: 1500, timeout: 30000, routes: [] };
  const list = (v) => String(v).split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case "--store": o.store = next(); break;
      case "--routes": o.routes.push(...list(next())); break;
      case "--locales": o.locales = list(next()); break;
      case "--themes": o.themes = list(next()); break;
      case "--out": o.out = next(); break;
      case "--base": o.base = next(); break;
      case "--session": o.session = next(); break;
      case "--session-file": o.sessionFile = next(); break;
      case "--settle": o.settle = Number(next()); break;
      case "--timeout": o.timeout = Number(next()); break;
      case "--viewport": (o.viewports ??= []).push(...String(next()).split(",").map((v) => {
        const m = /^(\d+)x(\d+)$/.exec(v.trim());
        if (!m) throw new Error(`--viewport: expected WxH, got "${v}"`);
        return { width: Number(m[1]), height: Number(m[2]) };
      })); break;
      case "--dsf": o.dsf = Number(next()); break;
      case "--full-page": o.fullPage = true; break;
      case "--dry-run": o.dryRun = true; break;
      case "--help": case "-h": o.help = true; break;
      default: throw new Error(`unknown option "${a}" (see --help)`);
    }
  }
  return o;
}

function readSession(o) {
  if (o.session) return o.session.trim();
  if (process.env.PW_SESSION) return process.env.PW_SESSION.trim();
  const f = o.sessionFile ?? process.env.PW_SESSION_FILE;
  if (f && existsSync(f)) return readFileSync(f, "utf8").trim() || null;
  return null;
}

/** Expand the CLI into a flat list of capture jobs (one per route × locale × theme × viewport). */
function plan(o) {
  const spec = store(o.store);
  const routes = o.routes.length ? o.routes : ["/"];
  const viewports = o.viewports ?? (spec.viewport ? [spec.viewport] : [null]);
  const dsf = o.dsf ?? spec.deviceScaleFactor ?? 1;
  const jobs = [];
  for (const locale of o.locales) {
    for (const theme of o.themes) {
      routes.forEach((path, index) => {
        for (const viewport of viewports) {
          jobs.push({
            spec,
            locale,
            theme,
            path,
            viewport,
            deviceScaleFactor: dsf,
            file: shotFile(spec, { out: o.out, locale, theme }, index, path),
            capture: spec.surface === "web" ? "browser" : spec.surface,
          });
        }
      });
    }
  }
  return jobs;
}

function validate(o) {
  const spec = store(o.store);
  if (o.dryRun) return;
  if (spec.surface === "asset") {
    throw new Error(`"${o.store}" is a brand asset, not a screen capture — produce it with brand tooling`);
  }
  if (NEEDS_EMULATOR.has(spec.surface)) {
    throw new Error(`"${o.store}" is a ${spec.surface} surface — capture on a device/${spec.surface} (see README.md), not here`);
  }
}

async function main(argv) {
  let o;
  try {
    o = parse(argv);
  } catch (e) {
    console.error(`store-shots/capture: ${e.message}`);
    return 2;
  }
  if (o.help || argv.length === 0) {
    console.log(HELP);
    return 0;
  }
  validate(o);

  const jobs = plan(o);
  const session = readSession(o);
  const base = (o.base ?? process.env.PW_BASE_URL ?? "http://127.0.0.1:3737").replace(/\/$/, "");

  const expected = captureCanvas({ ...store(o.store), viewport: jobs[0]?.viewport, deviceScaleFactor: jobs[0]?.deviceScaleFactor });
  console.log(
    `store-shots/capture: ${o.store} → ${o.out}  ${jobs.length} shot(s)  base=${base}  ` +
      `session=${session ? "minted" : "anonymous"}  canvas=${expected ? `${expected.width}×${expected.height}` : "n/a"}`,
  );

  if (o.dryRun) {
    for (const j of jobs) console.log(`  [${j.capture}] ${j.file}`);
    console.log("  (dry run — no browser launched)");
    return 0;
  }

  const { chromium } = await import("@playwright/test");
  const url = new URL(base);
  const SSE_PATTERN = /\/api\/(events|notify\/stream|home\/events)(\?|$)|\/(stream|probe-stream)(\?|$)/;
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  let written = 0;
  let failed = 0;
  try {
    for (const j of jobs) {
      const context = await browser.newContext({
        baseURL: base,
        viewport: j.viewport,
        deviceScaleFactor: j.deviceScaleFactor,
        colorScheme: j.theme,
        reducedMotion: "reduce",
        locale: j.locale === "ro" ? "ro-RO" : "en-US",
      });
      const cookieBase = { domain: url.hostname, path: "/", sameSite: "Lax" };
      await context.addCookies([
        { ...cookieBase, name: "vmui_locale", value: j.locale },
        { ...cookieBase, name: "vmui_appearance", value: encodeURIComponent(JSON.stringify({ theme: j.theme })) },
        ...(session ? [{ ...cookieBase, name: "vmui_session", value: session, httpOnly: true }] : []),
      ]);
      await context.addInitScript(([t]) => {
        try {
          localStorage.setItem("theme", t);
          localStorage.setItem("vmui:appearance", JSON.stringify({ theme: t }));
        } catch {
          /* storage blocked */
        }
      }, [j.theme]);
      await context.route(SSE_PATTERN, (r) => r.abort());

      const page = await context.newPage();
      try {
        const res = await page.goto(`${base}${j.path}`, { waitUntil: "load", timeout: o.timeout });
        await page.waitForTimeout(o.settle);
        mkdirSync(dirname(resolve(HERE, "..", "..", j.file)), { recursive: true });
        await page.screenshot({ path: resolve(HERE, "..", "..", j.file), fullPage: Boolean(o.fullPage) });
        written++;
        console.log(`  wrote ${j.file}  (${res ? res.status() : "?"})`);
      } catch (e) {
        failed++;
        console.error(`  FAILED ${j.path} [${j.locale}/${j.theme}] — ${e.message}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`store-shots/capture: ${written} written, ${failed} failed`);
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (c) => process.exit(c),
  (e) => {
    console.error(`store-shots/capture: ${e.message}`);
    process.exit(1);
  },
);
