#!/usr/bin/env node
// Gate: every LEGAL / STORE-VISIBLE URL must name ONE allowed base host.
//
// The stores (Google Play, App Store, Microsoft Store) and the winget manifest each carry a
// privacy / support / marketing / account-deletion URL. Those URLs must all point at the SAME
// host, or the product silently drifts: one listing keeps a dead or throw-away host while
// another moves on. This script fails (exit 1) on `path:line` findings the moment a store-visible
// URL names a host other than the allowed base.
//
// ONE source of truth for the base: `src/lib/legal/config.ts`
//   - `DEFAULT_PUBLIC_URL` (the value baked into the served legal pages), overridable by the
//   - `VATRA_PUBLIC_URL` env var, which wins when set.
// Nothing is hard-coded here, so flipping the base in ONE place flips this gate.
//
// usage:
//   node scripts/ci/check-legal-urls.mjs                 # scan the default store-visible set
//   node scripts/ci/check-legal-urls.mjs --files a.json,b.json   # scan explicit files (also used by the test)
//   node scripts/ci/check-legal-urls.mjs --allow-hosts vatra.dragoscatalin.ro   # tolerated second host
//   VATRA_PUBLIC_URL=https://vatra.dragoscatalin.ro node scripts/ci/check-legal-urls.mjs
//
// exit: 0 = every store-visible URL uses the base host
//       1 = at least one URL names a different host (findings printed as `path:line`)
//       2 = bad input (the base could not be read)
//
// `--allow-hosts a,b` marks hosts as TOLERATED: their findings are still printed, but they do not
// fail the gate. It exists for one real situation — the Microsoft/winget listings name the product
// domain while the base is still the interim demo host, a drift the owner is closing by deploying
// the domain. Without the flag the gate fails loudly, which is the correct default.
import { readFileSync, statSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve, relative } from "node:path";
import process from "node:process";

/** Keys whose string value is a store-consumed URL (must follow the base). JSON camelCase + winget PascalCase. */
export const URL_KEYS = [
  "privacyPolicyUrl",
  "supportUrl",
  "marketingUrl",
  "dataDeletionUrl",
  "dataDeletionRequest",
  "accountDeletionUrl",
  "website",
  "webUrl",
  "installerUrl",
  "PublisherUrl",
  "PublisherSupportUrl",
  "PrivacyUrl",
  "PackageUrl",
];

// One line, one key:url pair. Matches JSON (`"privacyPolicyUrl": "https://…"`) and YAML
// (`PrivacyUrl: https://…`). Skips prose (`$comment`, `intendedDomain`, TODOs) because those are
// not in URL_KEYS.
const LINE_RE = new RegExp(
  String.raw`\b(${URL_KEYS.join("|")})\b"?\s*[:=]\s*"?(https?:\/\/[^"'\s,]+)`,
);

/**
 * Store-visible files (relative to the repo root) whose URLs a store or a user reads.
 * `store/listing/**` is owned by the legal/store work; the others are read-only (another agent
 * owns some) but must obey the SAME base, which is the whole point of the gate.
 */
export const DEFAULT_TARGETS = [
  "store/listing/google-play.en.json",
  "store/listing/google-play.ro.json",
  "store/listing/apple-appstore.en.json",
  "store/listing/apple-appstore.ro.json",
  "store/listing/apple-macos.en.json",
  "store/listing/apple-macos.ro.json",
  "store/listing/microsoft-store.en.json",
  "store/listing/microsoft-store.ro.json",
  "apps/android/store/play.json", // other agent's file — read-only here
  "apps/desktop/store/partner-center.json",
  "apps/desktop/store/winget/manifests", // walked: every versioned *.yaml
];

/** Normalise a URL base: drop a trailing slash. */
const trimBase = (u) => u.replace(/\/+$/, "");

/**
 * Read the ONE allowed base from `src/lib/legal/config.ts` (`DEFAULT_PUBLIC_URL`), unless
 * `VATRA_PUBLIC_URL` is set, which wins (the same precedence the app uses).
 * @returns {{ base: string, host: string, source: string }}
 */
export function readAllowedBase(repoRoot, env = process.env) {
  const override = (env.VATRA_PUBLIC_URL || "").trim();
  if (override) {
    let host;
    try {
      host = new URL(trimBase(override)).host;
    } catch {
      throw new Error(`VATRA_PUBLIC_URL is not a valid URL: "${override}"`);
    }
    return { base: trimBase(override), host, source: "VATRA_PUBLIC_URL env" };
  }
  const configPath = resolve(repoRoot, "src/lib/legal/config.ts");
  let src;
  try {
    src = readFileSync(configPath, "utf8");
  } catch (e) {
    throw new Error(`cannot read ${configPath}: ${e.message}`);
  }
  const m = src.match(/export\s+const\s+DEFAULT_PUBLIC_URL\s*=\s*"([^"]+)"/);
  if (!m) throw new Error(`could not find DEFAULT_PUBLIC_URL in ${configPath}`);
  const base = trimBase(m[1]);
  let host;
  try {
    host = new URL(base).host;
  } catch {
    throw new Error(`the allowed base is not a valid URL: "${base}"`);
  }
  return { base, host, source: "config.ts DEFAULT_PUBLIC_URL" };
}

/** Scan one text blob; return findings `{ line, key, url, host }` for URLs not on `baseHost`. */
export function scanText(text, baseHost) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LINE_RE);
    if (!m) continue;
    const [, key, url] = m;
    let host;
    try {
      host = new URL(url).host;
    } catch {
      continue; // a placeholder that is not a URL yet — not a drift
    }
    if (host !== baseHost) findings.push({ line: i + 1, key, url, host });
  }
  return findings;
}

/**
 * Split findings into the ones that FAIL the gate and the ones TOLERATED by `--allow-hosts`.
 * Pure, so the CI decision is unit-tested rather than trusted; hosts are compared case-insensitively.
 * @returns {{ failing: Array, tolerated: Array }}
 */
export function splitFindings(findings, allowedHosts = []) {
  const allowed = new Set(allowedHosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean));
  const failing = [];
  const tolerated = [];
  for (const f of findings) (allowed.has(String(f.host).toLowerCase()) ? tolerated : failing).push(f);
  return { failing, tolerated };
}

/** Expand targets to a flat, repo-relative file list (directories are walked for json/yaml). */
function expandTargets(repoRoot, targets) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(json|ya?ml)$/i.test(e.name) && !/readme/i.test(e.name)) out.push(p);
    }
  };
  for (const t of targets) {
    const abs = resolve(repoRoot, t);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue; // a missing (e.g. versioned) target is skipped, never fatal
    }
    if (st.isDirectory()) walk(abs);
    else out.push(abs);
  }
  return out.map((p) => relative(repoRoot, p).split("\\").join("/"));
}

/**
 * Run the gate.
 * @returns {{ ok: boolean, base: object, findings: Array, files: string[] }}
 */
export function check({ repoRoot, env = process.env, files } = {}) {
  const base = readAllowedBase(repoRoot, env);
  const list = expandTargets(repoRoot, files ?? DEFAULT_TARGETS);
  const findings = [];
  for (const rel of list) {
    let text;
    try {
      text = readFileSync(resolve(repoRoot, rel), "utf8");
    } catch {
      continue;
    }
    for (const f of scanText(text, base.host)) findings.push({ file: rel, ...f });
  }
  return { ok: findings.length === 0, base, findings, files: list };
}

function main(argv) {
  const repoRoot = process.env.VATRA_REPO_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const i = argv.indexOf("--files");
  const files = i !== -1 && argv[i + 1] ? argv[i + 1].split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const h = argv.indexOf("--allow-hosts");
  const allowedHosts = h !== -1 && argv[h + 1] ? argv[h + 1].split(",") : [];

  let res;
  try {
    res = check({ repoRoot, files });
  } catch (e) {
    console.error(`✗ ${e.message}`);
    return 2;
  }

  const { failing, tolerated } = splitFindings(res.findings, allowedHosts);
  for (const f of res.findings) {
    const known = tolerated.includes(f);
    console.error(
      `${known ? "•" : "✗"} ${f.file}:${f.line}  ${f.key} = ${f.url}  (host ${f.host} ≠ base ${res.base.host}` +
        `${known ? ", tolerated" : ""})`,
    );
  }
  console.log(`allowed base: ${res.base.base}  (${res.base.source})`);
  if (failing.length > 0) {
    console.error(
      `✗ ${failing.length} legal/store URL(s) in ${res.files.length} file(s) name a host other than the base — ` +
        `switch them together (scripts/ops/map-vatra-domain.ps1) or set the base`,
    );
    return 1;
  }
  console.log(
    `✓ ${res.files.length} store-visible file(s) all use the base host ${res.base.host}` +
      (tolerated.length ? ` (${tolerated.length} tolerated finding(s) on ${allowedHosts.join(", ")})` : ""),
  );
  return 0;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
