// devcloud ci-controller (DC-041): GitHub App webhook `workflow_job` -> one JIT runner VM per job.
// queued      -> JIT runner config (GitHub App installation token) + GCE VM (Spot, falls back to
//                Standard across zones), record ci/vms/<vm>.json
// in_progress -> note which runner picked the job
// completed   -> delete that runner's VM, write ci/jobs/<id>.json with duration + cost
// janitor     -> every webhook (max once / 5 min) deletes gha-* VMs that are TERMINATED (powered
//                off after their job) or older than MAX_RUN_SEC + 10 min.
// reconcile   -> every RECONCILE_SEC (and after webhooks, max once / min): a JIT runner takes ANY queued job
//                with its labels, so a job whose VM was taken by another job (or that was deferred at
//                MAX_RUNNERS) never gets a webhook again. List queued devcloud jobs in ALLOW_REPOS and start
//                one VM per job not covered by an idle/booting runner, up to MAX_RUNNERS live gha-* VMs.
// fallback    -> no capacity, or a Spot VM preempted mid-job: cancel the run and re-run its failed
//                jobs once with devcloud disabled for that attempt (DC-043; App needs Actions: write).
//                The workflow's gate probes GET /health `capacityOk` and picks ubuntu-latest itself
//                when the controller is down or saw no capacity in the last CAPACITY_WINDOW_MIN.
//                Gate-free repos (DC-046, FALLBACK_VAR_REPOS): before the re-run the controller sets the
//                repo variable DEVCLOUD_FALLBACK=1, which their runs-on reads (a full re-run sees the new
//                value, verified 2026-10-14); the next successful VM create clears it again.
//                App needs Variables: write on those repos.
// No npm dependencies: node:http, node:crypto, global fetch. Credentials: the Cloud Run SA via the
// metadata server; GitHub App id/key/webhook secret from Secret Manager (read lazily, cached).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = (k, d) => process.env[k] ?? d;
export const CFG = {
  project: env('CONTROL_PROJECT', 'dragos-devcloud'),
  runnerProject: env('RUNNER_PROJECT', 'codai-training'),
  zones: env('RUNNER_ZONES', 'europe-west4-a,europe-west4-b,europe-west4-c').split(','),
  // Default owner for calls that carry no repo; every job uses its own repo's owner (multi-org, DC-043).
  org: env('GH_ORG', 'codai-ro'),
  allowRepos: env('ALLOW_REPOS', 'codai-ro/codai-cc').split(','),
  // Repos whose workflows have no hosted gate and read vars.DEVCLOUD_FALLBACK in runs-on (DC-046).
  fallbackVarRepos: env('FALLBACK_VAR_REPOS', '').split(',').filter(Boolean),
  bucket: env('BUCKET', 'dragos-devcloud-devcloud-jobs'),
  runnerGroupId: Number(env('RUNNER_GROUP_ID', '1')),
  runnerVersion: env('RUNNER_VERSION', '2.338.0'),
  maxRunSec: Number(env('MAX_RUN_SEC', '7200')),
  // Live gha-* VMs at once. 2026-12-23: runners egress via Cloud NAT (codai-training-2 ci-nat-router/ci-nat),
  // so IN_USE_ADDRESSES (4) no longer binds; 8 = INSTANCES quota = N2_CPUS 32 / 4-vCPU n2.
  maxRunners: Number(env('MAX_RUNNERS', '8')),
  // vCPUs of live gha-* VMs at once (runner project N2_CPUS quota, codai-training-2 europe-west4 = 32 on
  // 2026-12-23). Jobs are started in serve order; one that does not fit waits (no starving the big profiles).
  maxVcpu: Number(env('MAX_VCPU', '32')),
  // GB of SSD-class boot disk (pd-balanced/pd-ssd) of live gha-* VMs at once: runner project SSD_TOTAL_GB quota
  // (codai-training-2 europe-west4 = 250 on 2026-12-23; launches past it fail QUOTA_EXCEEDED in every zone).
  maxSsdGb: Number(env('MAX_SSD_GB', '250')),
  // '1' = give each runner VM an ephemeral external IP (only for a runner project without Cloud NAT).
  externalIp: env('EXTERNAL_IP', '0') === '1',
  reconcileSec: Number(env('RECONCILE_SEC', '120')),
  // GitHub fails a job queued longer than 24 h, so older ones are not worth a VM.
  maxQueueAgeH: Number(env('MAX_QUEUE_AGE_H', '24')),
  // Comma-separated GitHub job ids served before everything else (before the event rank), e.g. a gate the owner
  // needs next. Every other filter (labels/profile, max age, idle-runner cover, slot/vCPU/SSD budget) still applies.
  priorityJobs: env('PRIORITY_JOBS', '').split(',').map((s) => s.trim()).filter(Boolean),
  idleMin: Number(env('IDLE_MIN', '20')),
  capacityWindowMin: Number(env('CAPACITY_WINDOW_MIN', '30')),
  imageProject: env('IMAGE_PROJECT', env('RUNNER_PROJECT', 'codai-training')),
  secretAppId: env('SECRET_APP_ID', 'devcloud-runners-app-id'),
  secretKey: env('SECRET_APP_KEY', 'devcloud-runners-app-key'),
  secretHook: env('SECRET_WEBHOOK', 'devcloud-runners-webhook-secret'),
};

// label -> VM shape + image family (DC-042, baked by infra/devcloud/images/bake.mjs in the runner
// project). A label `devcloud-<toolchain>` next to the size label picks another family, e.g.
// [self-hosted, devcloud-linux-16, devcloud-android-jdk21]. No baked image -> stock Ubuntu + the
// startup script's bootstrap. USD/hour = on-demand list rates europe-west4 (vCPU + GB RAM + disk
// GB-month), configured, not fetched: the job record says `costSource: "configured-rate"`.
export const PROFILES = {
  // Short jobs (1-5 min: lint gates, release helpers, crons). 50 GB = the baked images are 40 GB.
  // 2026-12-23 (owner-approved): n2 + pd-balanced, not c4d: codai-training-2 europe-west4 caps c4d at 8 vCPU
  // (2 runners) while N2_CPUS is 32. n2 cannot attach hyperdisk-balanced.
  // 2026-12-23 (owner-approved): pd-standard (HDD) so the small pool does not eat the 250 GB SSD_TOTAL_GB quota
  // (8 x 50 GB = 400); it counts against DISKS_TOTAL_GB (2048) instead. Slower I/O accepted for short jobs.
  // 2026-12-24: n2-standard-4 (16 GB), not n2-highcpu-4 (4 GB): on 4 GB, gate:platform's knip died with
  // "RangeError: Array buffer allocation failed" (oxc-parser), codai-cc job 158984552666. c4d-highcpu-4 had 7 GB.
  'devcloud-linux-4': { machine: 'n2-standard-4', vcpu: 4, memGb: 16, diskGb: 50, diskType: 'pd-standard', toolchain: 'node24' },
  // standard (4 GB/vCPU), not highcpu: codai verify at turbo --concurrency=8 OOM-killed (exit 137)
  // @codai/gateway#test + @codai/web#build on 30 GB every run 2026-10-12..15 (codai SP-42).
  // 2026-12-23 (owner-approved): all profiles on n2 + pd-balanced; c4d CPUS_PER_VM_FAMILY is 8 in codai-training-2.
  'devcloud-linux-16': { machine: 'n2-standard-16', vcpu: 16, memGb: 64, diskGb: 100, diskType: 'pd-balanced', toolchain: 'node24' },
  // custom 32 vCPU / 64 GB keeps the c4d-highcpu-32 memory (60 GB); n2-highcpu-32 has only 32 GB.
  'devcloud-linux-32': { machine: 'n2-custom-32-65536', vcpu: 32, memGb: 64, diskGb: 150, diskType: 'pd-balanced', toolchain: 'node24' },
  // DC-051: real Windows (Server 2025) for jobs that cannot cross-compile: debug Tauri exe + real-exe E2E over
  // CDP + Windows-only cargo/vitest (codai desktop). Startup = runner-startup.ps1 (windows-startup-script-ps1).
  'devcloud-win-16': { machine: 'n2-standard-16', vcpu: 16, memGb: 64, diskGb: 150, diskType: 'pd-balanced', toolchain: 'win-desktop', os: 'windows' },
  // Windows Server 2025 + a pinned Flutter SDK for the caelia Flutter app (flutter test / build windows; goldens
  // compared on Windows). Same VM shape as devcloud-win-16; toolchain label devcloud-win-flutter selects the image.
  'devcloud-win-flutter-16': { machine: 'n2-standard-16', vcpu: 16, memGb: 64, diskGb: 150, diskType: 'pd-balanced', toolchain: 'win-flutter', os: 'windows' },
};
export const TOOLCHAINS = ['node24', 'android-jdk21', 'rust-tauri-linux', 'rust-tauri-win', 'python-uv', 'flutter', 'polyglot', 'coq', 'win-desktop', 'win-flutter'];
// A toolchain image only boots on its own OS: a Linux size label never gets a Windows image and vice versa.
export const TOOLCHAIN_OS = { 'win-desktop': 'windows', 'win-flutter': 'windows' };
export const osOf = (x) => x?.os || 'linux';
const STOCK_IMAGE = 'projects/ubuntu-os-cloud/global/images/family/ubuntu-2404-lts-amd64';
const STOCK_IMAGE_WIN = 'projects/windows-cloud/global/images/family/windows-2025';
export const RATES = JSON.parse(env('RATES_JSON', JSON.stringify({
  // n2 europe-west4 list prices (USD, Cloud Billing Catalog 2026-12-23): vCPU-h, GB-h; Spot = separate rates;
  // pd-balanced GB-month. n2-custom (devcloud-linux-32) lists ~5% higher (0.0365421 / 0.0048972, Spot 0.01284 /
  // 0.001721); the predefined rate is used for all profiles.
  STANDARD: { vcpu: 0.034802, mem: 0.004664 },
  SPOT: { vcpu: 0.01223, mem: 0.001639 },
  diskGbMonth: 0.11,
  // pd-standard GB-month (Storage PD Capacity, europe-west4, 2026-12-23).
  diskGbMonthStd: 0.044,
  // Windows Server licence (premium image), per vCPU-hour, same on Spot and Standard.
  windowsVcpu: 0.046,
})));

const log = (severity, msg, extra = {}) => console.log(JSON.stringify({ severity, msg, ...extra }));

// ---------- pure helpers (unit-tested) ----------
export function verifySignature(secret, raw, header) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const want = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(header);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// Dependabot "Labeled runner" (repo setting, no API) queues its update job with ONLY this label.
export const DEPENDABOT_LABEL = 'devcloud-dependabot';
export function pickProfile(labels) {
  const l = (labels || []).map((x) => String(x).toLowerCase());
  if (l.length === 1 && l[0] === DEPENDABOT_LABEL) return { label: 'devcloud-linux-4', ...PROFILES['devcloud-linux-4'], toolchain: 'node24' };
  if (!l.includes('self-hosted')) return null;
  const name = l.find((x) => PROFILES[x]);
  if (!name) return null;
  const tc = l.map((x) => x.replace(/^devcloud-/, '')).find((x) => TOOLCHAINS.includes(x) && (TOOLCHAIN_OS[x] || 'linux') === osOf(PROFILES[name]));
  return { label: name, ...PROFILES[name], ...(tc ? { toolchain: tc } : {}) };
}

export function imageFamily(profile, project = CFG.imageProject) {
  return `projects/${project}/global/images/family/devcloud-ci-${profile.toolchain}`;
}

/** vCPUs of a machine type name or URL: n2-highcpu-4 -> 4, n2-custom-32-65536 -> 32. */
export function vcpuOf(machine) {
  const m = String(machine || '').split('/').pop();
  const c = m.match(/-custom-(\d+)-\d+$/);
  if (c) return Number(c[1]);
  const n = m.match(/-(\d+)$/);
  return n ? Number(n[1]) : 0;
}

/** GCE label value: lowercase letters/digits/dash/underscore, must start with a letter, max 63. */
function gceLabel(s) {
  const l = String(s).toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z]+/, '');
  return l.slice(0, 63) || 'unknown';
}

/**
 * Pin the image a VM booted from: the CONCRETE version behind the family, the family name, and whether
 * it is a baked devcloud image or the stock fallback (which boots with no toolchain at all).
 * `GET .../images/family/x` answers with the concrete image, so passing the API body as well as the
 * family selfLink names the bake that actually ran. Recorded on the VM (label + metadata) and in the
 * job record: without it, a job that booted a months-old bake and a job that booted the stock image
 * are indistinguishable after the fact.
 */
export function imagePin(image) {
  const selfLink = String((image && image.selfLink) || image || '');
  const m = /\/(?:projects\/([^/]+)\/global\/)?images\/(?:(family)\/)?([^/]+)$/.exec(selfLink);
  const isFamilyUrl = !!(m && m[2]);
  const family = (image && image.family) || (isFamilyUrl ? m[3] : null);
  const version = (image && image.name) || (m && !isFamilyUrl ? m[3] : null);
  return {
    project: (m && m[1]) || null,
    family,
    version,
    stock: /^projects\/(ubuntu-os-cloud|windows-cloud|debian-cloud|cos-cloud)\//.test(selfLink),
    label: gceLabel(version || family || 'unknown'),
  };
}

/** Image to boot when the toolchain family has no READY image yet. */
export function stockImage(profile) { return osOf(profile) === 'windows' ? STOCK_IMAGE_WIN : STOCK_IMAGE; }

/** Startup metadata item: Linux = startup-script (bash), Windows = windows-startup-script-ps1. */
export function startupItem(profile, scripts = STARTUP_SCRIPTS) {
  return osOf(profile) === 'windows' ? { key: 'windows-startup-script-ps1', value: scripts.windows } : { key: 'startup-script', value: scripts.linux };
}

/** Labels the JIT runner registers with: the job's own labels + OS + arch (GitHub matches runs-on on these). */
export function runnerLabels(labels, profile) {
  return [...new Set([...(labels || []), osOf(profile) === 'windows' ? 'windows' : 'linux', 'x64'])];
}

// Seconds from VM create to "runner online", parsed from the startup script's serial markers.
export function bootSecFromSerial(text) {
  const m = /::runner-online (\d+)s/.exec(text || '');
  return m ? Number(m[1]) : null;
}

// Re-run guard: only the FIRST attempt of a run falls back; a re-run that fails again stays failed.
export function shouldFallback(job, reason) {
  if (!job || Number(job.run_attempt || 1) > 1) return false;
  return reason === 'no-capacity' || reason === 'preempted';
}

export function rerunPath(runId) { return `/actions/runs/${runId}/rerun`; }

export const FALLBACK_VAR = 'DEVCLOUD_FALLBACK';
/** PATCH-then-POST plan for a repo variable: [method, path, body] (POST creates when PATCH is 404). */
export function fallbackVarRequests(value) {
  const body = { name: FALLBACK_VAR, value: String(value) };
  return { patch: ['PATCH', `/actions/variables/${FALLBACK_VAR}`, body], create: ['POST', '/actions/variables', body] };
}
export function usesFallbackVar(repo, list = CFG.fallbackVarRepos) { return list.includes(repo); }

export function isAbort(e) { return e?.name === 'TimeoutError' || e?.name === 'AbortError'; }

export function costUsd(profile, model, seconds) {
  const r = RATES[model] || RATES.STANDARD;
  const h = Math.max(0, seconds) / 3600;
  const licence = osOf(profile) === 'windows' ? profile.vcpu * (RATES.windowsVcpu ?? 0.046) : 0;
  const compute = h * (profile.vcpu * r.vcpu + profile.memGb * r.mem + licence);
  const disk = h * profile.diskGb * ((profile.diskType === 'pd-standard' ? (RATES.diskGbMonthStd ?? 0.044) : RATES.diskGbMonth) / 730);
  return Math.round((compute + disk) * 1e6) / 1e6;
}

// Disk types that count against the regional SSD_TOTAL_GB quota.
export const SSD_DISK_TYPES = ['pd-balanced', 'pd-ssd'];
export function ssdGbOf(profile) { return profile && SSD_DISK_TYPES.includes(profile.diskType) ? profile.diskGb : 0; }

/** SSD GB held by a live VM: its ssdgb label; a VM created before the label counts all its disk (all were pd-balanced). */
export function liveSsdGb(vm) {
  const l = vm?.labels?.ssdgb;
  if (l !== undefined && /^\d+$/.test(l)) return Number(l);
  return (vm?.disks || []).reduce((s, d) => s + Number(d.diskSizeGb || 0), 0);
}

export function vmName(jobId) { return `gha-${jobId}`; }

/** Backfill VM name: one per job per 10-min bucket, so two instances (or ticks) cannot double-start it. */
export function backfillVmName(jobId, now = Date.now()) { return `gha-${jobId}-b${Math.floor(now / 600000) % 100000}`; }

/** Runner-matching key of a label set (OS/arch labels are added by runnerLabels, not asked by runs-on). */
export function labelKey(labels) {
  return [...new Set((labels || []).map((x) => String(x?.name ?? x).toLowerCase()))].filter((x) => !['linux', 'windows', 'x64'].includes(x)).sort().join(',');
}

/**
 * Which queued jobs get a new runner VM: oldest first, skipping jobs covered by an idle or booting runner with
 * the same labels, jobs older than maxAgeMs and non-devcloud jobs, until `free` VM slots are used.
 */
// Serve order: PR runs gate merges, then pushes, then scheduled/other; oldest first inside a class.
const EVENT_RANK = { pull_request: 0, pull_request_target: 0, merge_group: 0, push: 1, workflow_dispatch: 1 };
export function eventRank(event) { return event in EVENT_RANK ? EVENT_RANK[event] : event ? 2 : 1; }

// PRIORITY_JOBS ids sort first (0), everything else after (1).
export function priorityRank(job, priority = CFG.priorityJobs) {
  return priority.length && priority.some((id) => String(id) === String(job.id)) ? 0 : 1;
}

export function planBackfill(jobs, idleKeys, free, now = Date.now(), maxAgeMs = CFG.maxQueueAgeH * 3600000, vcpuFree = Infinity, vcpuMax = CFG.maxVcpu, ssdFree = Infinity, ssdMax = CFG.maxSsdGb, priority = CFG.priorityJobs) {
  const spare = new Map();
  for (const k of idleKeys) spare.set(k, (spare.get(k) || 0) + 1);
  const out = [];
  let left = vcpuFree;
  let ssdLeft = ssdFree;
  for (const j of [...jobs].sort((a, b) => priorityRank(a, priority) - priorityRank(b, priority) || eventRank(a.event) - eventRank(b.event) || Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
    if (out.length >= free) break;
    const p = pickProfile(j.labels);
    if (!p || now - Date.parse(j.createdAt) > maxAgeMs) continue;
    // A profile bigger than the whole budget can never start: skip it instead of blocking the queue.
    if (vcpuMax > 0 && p.vcpu > vcpuMax) continue;
    if (ssdMax > 0 && ssdGbOf(p) > ssdMax) continue;
    const k = labelKey(j.labels);
    if ((spare.get(k) || 0) > 0) { spare.set(k, spare.get(k) - 1); continue; }
    // Head of line does not fit: stop, so running VMs drain until it does (smaller jobs would starve it).
    if (p.vcpu > left || ssdGbOf(p) > ssdLeft) break;
    left -= p.vcpu;
    ssdLeft -= ssdGbOf(p);
    out.push(j);
  }
  return out;
}

/**
 * Idle runners nobody needs: online, not busy, older than minAgeMs, beyond the queued demand for their label set.
 * A JIT runner whose job was cancelled (or taken by another runner) before pickup gets no `completed` webhook with
 * its name (runner_name ''), so onCompleted deletes nothing and the VM idles until idle-minutes, holding the vCPU/SSD
 * the head of the queue waits for (job 159001995988: n2-standard-16 idle while 29 jobs sat queued).
 * idle: [{ name, key, createdMs }]; returns the entries to reap.
 */
export function surplusIdleRunners(idle, jobs, now = Date.now(), minAgeMs = 300000) {
  const demand = new Map();
  for (const j of jobs) { const k = labelKey(j.labels); demand.set(k, (demand.get(k) || 0) + 1); }
  const out = [];
  for (const r of idle) {
    if ((demand.get(r.key) || 0) > 0) { demand.set(r.key, demand.get(r.key) - 1); continue; }
    if (now - r.createdMs >= minAgeMs) out.push(r);
  }
  return out;
}

/** `brivio-ro/brivio` -> `brivio-ro`; the App installation + org runner registration live on that owner. */
export function ownerOf(repo, fallback = CFG.org) {
  const o = String(repo || '').split('/')[0];
  return o || fallback;
}

export function appJwt(appId, pem, now = Math.floor(Date.now() / 1000)) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
  return `${data}.${crypto.sign('RSA-SHA256', Buffer.from(data), pem).toString('base64url')}`;
}

// ---------- GCP via metadata server ----------
let gtok = { v: '', exp: 0 };
async function gcpToken() {
  if (gtok.v && Date.now() < gtok.exp) return gtok.v;
  const r = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
  if (!r.ok) throw new Error(`metadata token ${r.status}`);
  const j = await r.json();
  gtok = { v: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  return gtok.v;
}
async function gapi(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await gcpToken()}`, 'Content-Type': 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  let body; try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  return { status: r.status, ok: r.ok, body };
}
const secrets = new Map();
async function secret(name) {
  const hit = secrets.get(name);
  if (hit && Date.now() - hit.at < 600000) return hit.v;
  const r = await gapi(`https://secretmanager.googleapis.com/v1/projects/${CFG.project}/secrets/${name}/versions/latest:access`);
  if (!r.ok) throw new Error(`secret ${name}: ${r.status}`);
  const v = Buffer.from(r.body.payload.data, 'base64').toString('utf8');
  secrets.set(name, { v, at: Date.now() });
  return v;
}
const gcs = {
  put: (o, doc) => gapi(`https://storage.googleapis.com/upload/storage/v1/b/${CFG.bucket}/o?uploadType=media&name=${encodeURIComponent(o)}`, { method: 'POST', body: JSON.stringify(doc, null, 1) }),
  get: async (o) => { const r = await gapi(`https://storage.googleapis.com/storage/v1/b/${CFG.bucket}/o/${encodeURIComponent(o)}?alt=media`); return r.ok ? r.body : null; },
};

// ---------- GitHub App ----------
const itoks = new Map(); // owner -> { v, exp }
async function installationToken(owner = CFG.org) {
  const hit = itoks.get(owner);
  if (hit && Date.now() < hit.exp) return hit.v;
  const jwt = appJwt((await secret(CFG.secretAppId)).trim(), await secret(CFG.secretKey));
  const h = { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'devcloud-ci-controller' };
  const inst = await (await fetch(`https://api.github.com/orgs/${owner}/installation`, { headers: h })).json();
  if (!inst.id) throw new Error(`app not installed on ${owner}: ${inst.message || ''}`);
  const t = await (await fetch(`https://api.github.com/app/installations/${inst.id}/access_tokens`, { method: 'POST', headers: h })).json();
  if (!t.token) throw new Error(`installation token: ${t.message || ''}`);
  itoks.set(owner, { v: t.token, exp: Date.parse(t.expires_at) - 300000 });
  return t.token;
}
async function jitConfig(name, labels, owner = CFG.org, profile = null) {
  const r = await fetch(`https://api.github.com/orgs/${owner}/actions/runners/generate-jitconfig`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await installationToken(owner)}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'devcloud-ci-controller' },
    body: JSON.stringify({ name, runner_group_id: CFG.runnerGroupId, labels: runnerLabels(labels, profile), work_folder: '_work' }),
  });
  const j = await r.json();
  if (r.status === 409) return null; // runner with this name exists = redelivery
  if (!j.encoded_jit_config) throw new Error(`jitconfig ${r.status}: ${j.message || ''}`);
  return { config: j.encoded_jit_config, runnerId: j.runner?.id ?? null };
}
/** Drop a JIT registration whose VM never started (else it stays offline in the org forever). */
async function deleteRunner(id, owner = CFG.org) {
  if (!id) return false;
  const r = await fetch(`https://api.github.com/orgs/${owner}/actions/runners/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${await installationToken(owner)}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'devcloud-ci-controller' },
  });
  return r.ok || r.status === 404;
}

// ---------- VMs ----------
const STARTUP_SCRIPTS = {
  linux: fs.readFileSync(path.join(HERE, 'runner-startup.sh'), 'utf8'),
  windows: fs.readFileSync(path.join(HERE, 'runner-startup.ps1'), 'utf8'),
};
const C = (p) => `https://compute.googleapis.com/compute/v1/projects/${CFG.runnerProject}/${p}`;

async function waitOp(zone, op) {
  for (let i = 0; i < 40; i++) {
    // operations.wait can hold the request longer than gapi's 30 s abort (2026-10-12: release-phone job
    // 114739261211 got a running VM but no record -> never deleted by `completed`). An abort = keep waiting.
    let r;
    try { r = await gapi(C(`zones/${zone}/operations/${op}/wait`), { method: 'POST' }); } catch (e) {
      if (isAbort(e)) continue;
      throw e;
    }
    if (r.body.status === 'DONE') return r.body.error ? r.body.error.errors?.map((e) => e.code + ': ' + e.message).join('; ') : null;
  }
  return 'operation wait timeout';
}

async function createVm(name, profile, jit, job) {
  const attempts = [];
  const fam = imageFamily(profile);
  const img = await gapi(`https://compute.googleapis.com/compute/v1/${fam}`);
  const sourceImage = img.ok ? img.body.selfLink : stockImage(profile);
  const baked = img.ok;
  const pin = imagePin(img.ok ? img.body : { selfLink: sourceImage });
  for (const model of ['SPOT', 'STANDARD']) {
    for (const zone of CFG.zones) {
      const sched = { provisioningModel: model, instanceTerminationAction: 'DELETE', maxRunDuration: { seconds: String(CFG.maxRunSec) }, automaticRestart: false, onHostMaintenance: 'TERMINATE' };
      const body = {
        name,
        machineType: `zones/${zone}/machineTypes/${profile.machine}`,
        disks: [{ boot: true, autoDelete: true, initializeParams: { sourceImage, diskSizeGb: String(profile.diskGb), diskType: `zones/${zone}/diskTypes/${profile.diskType}` } }],
        // No external IP by default: egress through Cloud NAT, so the IN_USE_ADDRESSES quota does not cap runners.
        networkInterfaces: [{ network: 'global/networks/default', ...(CFG.externalIp ? { accessConfigs: [{ type: 'ONE_TO_ONE_NAT', name: 'External NAT' }] } : {}) }],
        scheduling: sched,
        // No service account: the job VM holds no GCP credentials at all.
        serviceAccounts: [],
        labels: { purpose: 'ci', owner: 'devcloud', job: String(job.id), repo: job.repo.replace(/[^a-z0-9-]/gi, '-').toLowerCase().slice(0, 60), image: pin.label, ssdgb: String(ssdGbOf(profile)) },
        metadata: { items: [
          startupItem(profile),
          { key: 'jit-config', value: jit },
          { key: 'idle-minutes', value: String(CFG.idleMin) },
          { key: 'runner-version', value: CFG.runnerVersion },
          // Which bake this VM boots (DC-071): answerable from the VM itself, not only from the log.
          ...(pin.family ? [{ key: 'image-family', value: pin.family }] : []),
          ...(pin.version ? [{ key: 'image-version', value: pin.version }] : []),
          { key: 'image-stock', value: String(pin.stock) },
        ] },
      };
      const r = await gapi(C(`zones/${zone}/instances`), { method: 'POST', body: JSON.stringify(body) });
      if (r.status === 409) {
        // Same name already taken. Only a live instance counts as "ours"; one still being deleted (backfill names
        // repeat inside a 10-min bucket: 2026-12-23 gha-158221417794-b96776) must not be recorded as created.
        const cur = await gapi(C(`zones/${zone}/instances/${name}`));
        if (cur.ok && ['PROVISIONING', 'STAGING', 'RUNNING'].includes(cur.body.status) && cur.body.labels?.job === String(job.id)) {
          return { zone, model, existed: true, attempts, image: sourceImage, baked, pin };
        }
        const e = new Error(`name busy: ${name} in ${zone} is ${cur.ok ? cur.body.status : cur.status}`); e.code = 'name-busy'; throw e;
      }
      if (!r.ok) { attempts.push(`${zone}/${model}: ${r.status} ${r.body.error?.message || ''}`); continue; }
      const err = await waitOp(zone, r.body.name);
      if (!err) return { zone, model, attempts, image: sourceImage, baked, pin };
      attempts.push(`${zone}/${model}: ${err}`);
    }
  }
  const e = new Error(`no capacity: ${attempts.join(' | ')}`); e.code = 'no-capacity'; throw e;
}

async function deleteVm(name, zone) {
  const r = await gapi(C(`zones/${zone}/instances/${name}`), { method: 'DELETE' });
  return r.ok || r.status === 404;
}

async function serialText(name, zone) {
  const r = await gapi(C(`zones/${zone}/instances/${name}/serialPort?port=1`));
  return r.ok ? String(r.body.contents || '') : '';
}

// ---------- capacity state (GET /health -> capacityOk) ----------
const capacity = { lastFailAt: 0, lastOkAt: 0, lastError: '' };
let capLoaded = false;
async function loadCapacity() {
  if (capLoaded) return; capLoaded = true;
  const s = await gcs.get('ci/state/capacity.json').catch(() => null);
  if (s) Object.assign(capacity, s);
}
async function noteCapacity(ok, err = '') {
  await loadCapacity().catch(() => {});
  if (ok) capacity.lastOkAt = Date.now(); else { capacity.lastFailAt = Date.now(); capacity.lastError = String(err).slice(0, 500); }
  await gcs.put('ci/state/capacity.json', capacity).catch(() => {});
}
export function capacityOk(state, now = Date.now(), windowMin = CFG.capacityWindowMin) {
  return !state.lastFailAt || now - state.lastFailAt > windowMin * 60000 || state.lastOkAt > state.lastFailAt;
}

// ---------- GitHub fallback: cancel + re-run on GitHub-hosted ----------
async function ghRepo(method, repo, p, body) {
  const r = await fetch(`https://api.github.com/repos/${repo}${p}`, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: `Bearer ${await installationToken(ownerOf(repo))}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'devcloud-ci-controller' },
  });
  return { status: r.status, ok: r.ok, body: r.status === 204 ? {} : await r.json().catch(() => ({})) };
}
async function fallbackToGithub(job, reason) {
  if (!shouldFallback(job, reason)) { log('INFO', 'ci.fallback.skipped', { job: job.id, run: job.run_id, attempt: job.run_attempt, reason }); return; }
  // The workflow reads this in its gate: a re-run attempt whose marker exists runs on ubuntu-latest.
  await gcs.put(`ci/fallback/${job.run_id}.json`, { run: job.run_id, job: job.id, reason, at: new Date().toISOString() });
  await setFallbackVar(job.repo, '1').catch((e) => log('ERROR', 'ci.fallback.var.failed', { repo: job.repo, err: String(e.message || e) }));
  const c = await ghRepo('POST', job.repo, `/actions/runs/${job.run_id}/cancel`);
  for (let i = 0; i < 24; i++) {
    const r = await ghRepo('GET', job.repo, `/actions/runs/${job.run_id}`);
    if (r.body.status === 'completed') break;
    await new Promise((res) => setTimeout(res, 5000));
  }
  // Re-run the WHOLE run, not rerun-failed-jobs: the gate job succeeded in attempt 1 and GitHub splices its
  // stale outputs (runner=devcloud) into a failed-jobs re-run (actions/runner#1961), so verify would ask for a
  // self-hosted runner again and sit queued. A full re-run makes the gate read GET /fallback/<run> on attempt 2.
  const rr = await ghRepo('POST', job.repo, rerunPath(job.run_id));
  log(rr.ok ? 'INFO' : 'ERROR', 'ci.fallback.rerun', { job: job.id, run: job.run_id, reason, cancel: c.status, rerun: rr.status, msg: rr.body.message || '' });
}
// Repo variable read by gate-free workflows: '1' = run on ubuntu-latest, '0' = devcloud. Best effort:
// a failure is logged, never thrown (the webhook must not fail because of it).
const fallbackVarState = new Map(); // repo -> last value written by this instance
async function setFallbackVar(repo, value) {
  if (!usesFallbackVar(repo)) return;
  if (fallbackVarState.get(repo) === String(value)) return;
  const { patch, create } = fallbackVarRequests(value);
  let r = await ghRepo(...[patch[0], repo, patch[1], patch[2]]);
  if (r.status === 404) r = await ghRepo(create[0], repo, create[1], create[2]);
  if (r.ok) fallbackVarState.set(repo, String(value));
  log(r.ok ? 'INFO' : 'ERROR', 'ci.fallback.var', { repo, value: String(value), status: r.status, msg: r.body.message || '' });
}

export async function fallbackFor(runId) {
  return gcs.get(`ci/fallback/${runId}.json`);
}

// ---------- launch budget: one decision at a time, creates in flight counted ----------
// Two webhooks (or a webhook and a reconcile pass) used to read the same liveVms() and both start a VM: a create is
// not listed before GCE accepts its insert, after the jitconfig and image calls. 2026-12-26 15:28Z: 56 vCPU live
// under MAX_VCPU=16. Every launch decision runs under one lock and reserves its VM before the lock is released; a
// reservation holds budget until a listing that started after its launch was over has run (the VM is then either
// listed or gone).
const launches = new Map(); // reservation id -> { name, key, vcpu, ssdGb, doneAt } (doneAt 0 = create in flight)
let launchSeq = 0;
let launchLock = Promise.resolve();
function underLaunchLock(fn) {
  const run = launchLock.then(fn);
  launchLock = run.then(() => {}, () => {});
  return run;
}
function reserveLaunch(name, job, profile) {
  for (const [id, r] of launches) if (r.doneAt && Date.now() - r.doneAt > 600000) launches.delete(id);
  const id = ++launchSeq;
  launches.set(id, { name, key: labelKey(job.labels), vcpu: profile?.vcpu || 0, ssdGb: ssdGbOf(profile), doneAt: 0 });
  return id;
}
function settleLaunch(id, created) {
  if (!created) launches.delete(id);
  else if (launches.has(id)) launches.get(id).doneAt = Date.now();
}
/** Does a reservation still hold budget for a listing started at `listedAt` that does not show its VM? */
const pendingFor = (r, listedAt) => !r.doneAt || listedAt <= r.doneAt;
/** Budget in use: live gha-* VMs (listed from `listedAt`) plus reserved creates that listing cannot show yet. */
function budgetUse(live, listedAt) {
  const listed = new Set(live.map((v) => v.name));
  const use = { count: live.length, vcpu: live.reduce((s, v) => s + v.vcpu, 0), ssd: live.reduce((s, v) => s + v.ssdGb, 0), inflight: 0 };
  for (const r of launches.values()) if (!listed.has(r.name) && pendingFor(r, listedAt)) { use.count++; use.vcpu += r.vcpu; use.ssd += r.ssdGb; use.inflight++; }
  return use;
}

// ---------- webhook handlers ----------
export async function onQueued(p) {
  const job = { id: p.workflow_job.id, run: p.workflow_job.run_id, run_id: p.workflow_job.run_id, run_attempt: p.workflow_job.run_attempt, name: p.workflow_job.name, repo: p.repository.full_name, labels: p.workflow_job.labels };
  const prof = pickProfile(job.labels);
  const name = vmName(job.id);
  // At the VM cap a create can only fail on quota (and trigger the hosted fallback): leave it to reconcile.
  const reservation = await underLaunchLock(async () => {
    const listedAt = Date.now();
    const use = budgetUse(await liveVms(), listedAt);
    const need = prof?.vcpu || 0;
    const needSsd = ssdGbOf(prof);
    if ((CFG.maxRunners > 0 && use.count >= CFG.maxRunners) || (CFG.maxVcpu > 0 && use.vcpu + need > CFG.maxVcpu) || (CFG.maxSsdGb > 0 && use.ssd + needSsd > CFG.maxSsdGb)) {
      log('INFO', 'ci.queued.deferred', { job: job.id, repo: job.repo, live: use.count, inflight: use.inflight, max: CFG.maxRunners, liveVcpu: use.vcpu, need, maxVcpu: CFG.maxVcpu, liveSsd: use.ssd, needSsd, maxSsdGb: CFG.maxSsdGb });
      return 0;
    }
    return reserveLaunch(name, job, prof);
  });
  if (!reservation) return;
  let rec = null;
  try { rec = await launch(job, name, true); } finally { settleLaunch(reservation, !!rec); }
}

async function launch(job, name, allowFallback) {
  const profile = pickProfile(job.labels);
  const t0 = Date.now();
  const jit = await jitConfig(name, job.labels, ownerOf(job.repo), profile);
  if (!jit) { log('INFO', 'ci.queued.duplicate', { job: job.id, vm: name }); return null; }
  let vm;
  try { vm = await createVm(name, profile, jit.config, job); } catch (e) {
    const dropped = await deleteRunner(jit.runnerId, ownerOf(job.repo)).catch(() => false);
    log('INFO', 'ci.runner.unregistered', { job: job.id, vm: name, runnerId: jit.runnerId, ok: dropped, reason: e.code || 'error' });
    if (e.code === 'no-capacity' && allowFallback) { await noteCapacity(false, e.message); await fallbackToGithub(job, 'no-capacity'); }
    throw e;
  }
  await noteCapacity(true);
  // Capacity is back: gate-free repos return to devcloud for their next run.
  await setFallbackVar(job.repo, '0').catch((e) => log('ERROR', 'ci.fallback.var.failed', { repo: job.repo, err: String(e.message || e) }));
  const rec = { vm: name, job: job.id, run: job.run_id, attempt: job.run_attempt, repo: job.repo, jobName: job.name, labels: job.labels, backfill: !allowFallback, label: profile.label, os: osOf(profile), toolchain: profile.toolchain, image: vm.image, baked: vm.baked, imageFamily: vm.pin?.family ?? null, imageVersion: vm.pin?.version ?? null, imageStock: vm.pin?.stock ?? null, machine: profile.machine, zone: vm.zone, model: vm.model, createdAt: new Date().toISOString(), createSec: (Date.now() - t0) / 1000, attempts: vm.attempts };
  await gcs.put(`ci/vms/${name}.json`, rec);
  log('INFO', 'ci.vm.created', rec);
  return rec;
}

// ---------- reconcile: queued jobs that lost their runner ----------
/** gha-* VMs that still hold a slot (anything not TERMINATED, STOPPING included: it keeps its address). */
async function liveVms() {
  const out = [];
  for (const zone of CFG.zones) {
    const r = await gapi(C(`zones/${zone}/instances?filter=${encodeURIComponent('name eq "gha-.*"')}`));
    if (!r.ok) throw new Error(`instances.list ${zone}: ${r.status}`);
    for (const vm of r.body.items || []) if (vm.status !== 'TERMINATED') out.push({ name: vm.name, zone, status: vm.status, createdMs: Date.parse(vm.creationTimestamp), vcpu: vcpuOf(vm.machineType), ssdGb: liveSsdGb(vm) });
  }
  return out;
}

async function ghApi(owner, p) {
  const r = await fetch(`https://api.github.com${p}`, { headers: { Authorization: `Bearer ${await installationToken(owner)}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'devcloud-ci-controller' }, signal: AbortSignal.timeout(30000) });
  return { status: r.status, ok: r.ok, body: await r.json().catch(() => ({})) };
}

// Every status a run can have while one of its jobs waits for a runner: GitHub also reports such a run as "pending",
// "waiting" or "requested" (2026-12-27: run 52120575895 was "pending" while its devcloud-win-16 job was queued; the
// reconcile listed only queued + in_progress runs, never saw it, and the Windows pool sat empty for hours).
export const OPEN_RUN_STATUSES = ['queued', 'in_progress', 'pending', 'waiting', 'requested'];
const RUN_PAGE = 100;
const MAX_RUN_PAGES = 10;

async function queuedDevcloudJobs(skipOwners = new Set()) {
  const jobs = [];
  for (const repo of CFG.allowRepos) {
    if (skipOwners.has(ownerOf(repo))) continue;
    try {
      const seenRuns = new Set();
      for (const status of OPEN_RUN_STATUSES) {
        for (let page = 1; page <= MAX_RUN_PAGES; page++) {
          const runs = await ghRepo('GET', repo, `/actions/runs?status=${status}&per_page=${RUN_PAGE}&page=${page}`);
          const list = runs.body.workflow_runs || [];
          for (const run of list) {
            if (seenRuns.has(run.id)) continue; // a run can change status between two listings
            seenRuns.add(run.id);
            const js = await ghRepo('GET', repo, `/actions/runs/${run.id}/attempts/${run.run_attempt || 1}/jobs?per_page=100`);
            for (const j of js.body.jobs || []) {
              if (j.status === 'queued' && pickProfile(j.labels)) jobs.push({ id: j.id, run_id: j.run_id, run_attempt: j.run_attempt, name: j.name, repo, labels: j.labels, createdAt: j.created_at, event: run.event });
            }
          }
          if (list.length < RUN_PAGE) break;
          if (page === MAX_RUN_PAGES) log('WARNING', 'ci.reconcile.runs.truncated', { repo, status, pages: MAX_RUN_PAGES });
        }
      }
    } catch (e) { log('WARNING', 'ci.reconcile.repo.failed', { repo, err: String(e.message || e) }); }
  }
  return jobs;
}

let reconciling = false;
export async function reconcile() {
  if (reconciling) return null;
  reconciling = true;
  try {
    const vms = await liveVms();
    const runners = new Map();
    // An owner without the App (e.g. a user account: /orgs/* is 404) cannot get JIT runners; skip it, do not abort.
    const skip = new Set();
    for (const owner of new Set(CFG.allowRepos.map((r) => ownerOf(r)))) {
      try {
        for (let page = 1; page <= 10; page++) {
          const r = await ghApi(owner, `/orgs/${owner}/actions/runners?per_page=100&page=${page}`);
          if (!r.ok) throw new Error(`runners ${owner}: ${r.status}`);
          const list = r.body.runners || [];
          for (const x of list) if (String(x.name).startsWith('gha-')) runners.set(x.name, { ...x, owner });
          if (list.length < 100) break;
        }
      } catch (e) {
        skip.add(owner);
        log('WARNING', 'ci.reconcile.owner.skipped', { owner, err: String(e.message || e) });
      }
    }
    // Supply: online idle runners, plus VMs still booting (no runner registered yet, younger than 10 min).
    const idle = [];
    const idleRunners = [];
    for (const vm of vms) {
      const rn = runners.get(vm.name);
      if (rn) {
        if (!rn.busy && rn.status === 'online') {
          idle.push(labelKey(rn.labels));
          idleRunners.push({ name: vm.name, zone: vm.zone, key: labelKey(rn.labels), createdMs: vm.createdMs, id: rn.id, owner: rn.owner });
        }
        continue;
      }
      if (vm.status !== 'STOPPING' && Date.now() - vm.createdMs < 600000) {
        const rec = await gcs.get(`ci/vms/${vm.name}.json`).catch(() => null);
        idle.push(rec?.labels ? labelKey(rec.labels) : `?${vm.name}`);
      }
    }
    const jobs = await queuedDevcloudJobs(skip);
    // Reap idle runners with no queued job for their labels. Unregister first: GitHub refuses (422) to remove a
    // runner that just took a job, so a job assigned since the runners list was read never loses its VM.
    const reaped = new Set();
    for (const r of surplusIdleRunners(idleRunners, jobs)) {
      const dropped = await deleteRunner(r.id, r.owner).catch(() => false);
      if (!dropped) { log('INFO', 'ci.reconcile.reap.skipped', { vm: r.name, runnerId: r.id }); continue; }
      const ok = await deleteVm(r.name, r.zone);
      log('INFO', 'ci.reconcile.reap', { vm: r.name, zone: r.zone, key: r.key, ageSec: Math.round((Date.now() - r.createdMs) / 1000), ok });
      if (ok) {
        reaped.add(r.name);
        const i = idle.indexOf(r.key);
        if (i >= 0) idle.splice(i, 1);
      }
    }
    // The budget is read again under the launch lock: webhooks may have started VMs since `vms` was listed.
    const seen = new Set(vms.map((v) => v.name));
    const { plan, names, ids, live } = await underLaunchLock(async () => {
      const listedAt = Date.now();
      const fresh = (await liveVms()).filter((v) => !reaped.has(v.name));
      const use = budgetUse(fresh, listedAt);
      const listed = new Set(fresh.map((v) => v.name));
      // A VM started (or being started) since `vms` was listed serves a queued job with its labels, like a booting one.
      const supply = [...idle];
      for (const r of launches.values()) if (!seen.has(r.name) && (listed.has(r.name) || pendingFor(r, listedAt))) supply.push(r.key);
      const free = Math.max(0, CFG.maxRunners - use.count);
      const freeVcpu = CFG.maxVcpu > 0 ? Math.max(0, CFG.maxVcpu - use.vcpu) : Infinity;
      const freeSsd = CFG.maxSsdGb > 0 ? Math.max(0, CFG.maxSsdGb - use.ssd) : Infinity;
      const plan = planBackfill(jobs, supply, free, undefined, undefined, freeVcpu, undefined, freeSsd);
      log('INFO', 'ci.reconcile', { queued: jobs.length, live: use.count, inflight: use.inflight, idle: supply.length, free, liveVcpu: use.vcpu, freeVcpu, liveSsd: use.ssd, freeSsd, start: plan.map((j) => `${j.repo}#${j.id}`) });
      const names = plan.map((j) => backfillVmName(j.id));
      return { plan, names, ids: plan.map((j, i) => reserveLaunch(names[i], j, pickProfile(j.labels))), live: use.count };
    });
    let started = 0;
    try {
      for (const [i, job] of plan.entries()) {
        let rec = null;
        try { rec = await launch(job, names[i], false); } catch (e) {
          log('WARNING', 'ci.reconcile.launch.failed', { job: job.id, repo: job.repo, err: String(e.message || e).slice(0, 500) });
          if (e.code === 'no-capacity') break;
        } finally { settleLaunch(ids[i], !!rec); }
        if (rec) started++;
      }
    } finally {
      // Planned but never launched (no capacity): give the budget back.
      for (const id of ids) if (launches.get(id)?.doneAt === 0) launches.delete(id);
    }
    return { queued: jobs.length, live, started };
  } finally { reconciling = false; }
}

let lastReconcile = 0;
function maybeReconcile() {
  if (CFG.reconcileSec <= 0 || Date.now() - lastReconcile < 60000) return;
  lastReconcile = Date.now();
  reconcile().catch((e) => log('WARNING', 'ci.reconcile.failed', { err: String(e.message || e) }));
}

async function onCompleted(p) {
  const wj = p.workflow_job;
  const runner = wj.runner_name || '';
  const vmRec = runner.startsWith('gha-') ? await gcs.get(`ci/vms/${runner}.json`) : null;
  const now = new Date();
  let deleted = false;
  let bootSec = null; let preempted = false;
  if (vmRec && !vmRec.deletedAt) {
    bootSec = bootSecFromSerial(await serialText(runner, vmRec.zone).catch(() => ''));
    // Spot preemption: the instance is gone/terminated by GCE while the job did not succeed.
    if (vmRec.model === 'SPOT' && wj.conclusion !== 'success' && wj.conclusion !== 'cancelled') {
      const g = await gapi(C(`zones/${vmRec.zone}/operations?filter=${encodeURIComponent(`(targetLink eq ".*/instances/${runner}") AND (operationType eq "compute.instances.preempted")`)}`));
      preempted = (g.body.items || []).length > 0;
    }
    deleted = await deleteVm(runner, vmRec.zone);
    vmRec.deletedAt = now.toISOString();
    vmRec.bootSec = bootSec;
    await gcs.put(`ci/vms/${runner}.json`, vmRec);
  }
  const prof = vmRec ? PROFILES[vmRec.label] : null;
  const vmSec = vmRec ? (now - Date.parse(vmRec.createdAt)) / 1000 : null;
  const jobSec = wj.started_at && wj.completed_at ? (Date.parse(wj.completed_at) - Date.parse(wj.started_at)) / 1000 : null;
  const queueSec = wj.created_at && wj.started_at ? (Date.parse(wj.started_at) - Date.parse(wj.created_at)) / 1000 : null;
  const rec = {
    job: wj.id, run: wj.run_id, repo: p.repository.full_name, jobName: wj.name, workflow: wj.workflow_name, conclusion: wj.conclusion,
    attempt: wj.run_attempt ?? null,
    runner, vm: vmRec?.vm ?? null, machine: vmRec?.machine ?? null, zone: vmRec?.zone ?? null, model: vmRec?.model ?? null,
    toolchain: vmRec?.toolchain ?? null, image: vmRec?.image ?? null, baked: vmRec?.baked ?? null,
    imageFamily: vmRec?.imageFamily ?? null, imageVersion: vmRec?.imageVersion ?? null, imageStock: vmRec?.imageStock ?? null,
    queueSec, jobSec, vmSec, bootSec, preempted, vmDeleted: deleted,
    costUsd: prof ? costUsd(prof, vmRec.model, vmSec) : null, costSource: 'configured-rate',
    recordedAt: now.toISOString(),
  };
  await gcs.put(`ci/jobs/${wj.id}.json`, rec);
  log('INFO', 'ci.job.completed', rec);
  if (preempted) await fallbackToGithub({ id: wj.id, run_id: wj.run_id, run_attempt: wj.run_attempt, repo: p.repository.full_name }, 'preempted');
}

let lastJanitor = 0;
async function janitor() {
  if (Date.now() - lastJanitor < 300000) return;
  lastJanitor = Date.now();
  for (const zone of CFG.zones) {
    const r = await gapi(C(`zones/${zone}/instances?filter=${encodeURIComponent('name eq "gha-.*"')}`));
    for (const vm of r.body.items || []) {
      const ageSec = (Date.now() - Date.parse(vm.creationTimestamp)) / 1000;
      if (vm.status === 'TERMINATED' || ageSec > CFG.maxRunSec + 600) {
        const ok = await deleteVm(vm.name, zone);
        log('INFO', 'ci.janitor.delete', { vm: vm.name, zone, status: vm.status, ageSec: Math.round(ageSec), ok });
      }
    }
  }
}

export async function handle(event, payload) {
  if (event === 'ping') return { status: 200, body: 'pong' };
  if (event !== 'workflow_job') return { status: 202, body: 'ignored event' };
  const repo = payload.repository?.full_name;
  if (!CFG.allowRepos.includes(repo)) return { status: 202, body: 'repo not allowed' };
  if (!pickProfile(payload.workflow_job?.labels)) return { status: 202, body: 'not a devcloud job' };
  const work = payload.action === 'queued' ? onQueued(payload)
    : payload.action === 'completed' ? onCompleted(payload)
    : payload.action === 'in_progress' ? Promise.resolve(log('INFO', 'ci.job.started', { job: payload.workflow_job.id, runner: payload.workflow_job.runner_name }))
    : Promise.resolve();
  // Answer GitHub at once (10 s limit); the service runs with CPU always allocated.
  work.catch((e) => log('ERROR', `ci.${payload.action}.failed`, { job: payload.workflow_job.id, err: String(e.message || e) }))
    .finally(() => janitor().catch((e) => log('WARNING', 'ci.janitor.failed', { err: String(e.message || e) })).finally(maybeReconcile));
  return { status: 202, body: 'accepted' };
}

// ---------- HTTP ----------
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') {
        await loadCapacity().catch(() => {});
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rev: process.env.K_REVISION || 'local', capacityOk: capacityOk(capacity), fallbackVarRepos: CFG.fallbackVarRepos, lastCapacityFailAt: capacity.lastFailAt ? new Date(capacity.lastFailAt).toISOString() : null }));
        return;
      }
      // Gate probe for a re-run attempt: did the controller fall this run back to GitHub-hosted?
      const fb = req.method === 'GET' && /^\/fallback\/(\d+)$/.exec(req.url || '');
      if (fb) { const f = await fallbackFor(fb[1]); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ fallback: !!f, reason: f?.reason ?? null })); return; }
      if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404); res.end(); return; }
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 5 * 1024 * 1024) { res.writeHead(413); res.end(); return; } chunks.push(c); }
      const raw = Buffer.concat(chunks);
      if (!verifySignature(await secret(CFG.secretHook), raw, req.headers['x-hub-signature-256'])) {
        log('WARNING', 'ci.webhook.bad_signature', { delivery: req.headers['x-github-delivery'] || '' });
        res.writeHead(401); res.end('bad signature'); return;
      }
      const out = await handle(String(req.headers['x-github-event'] || ''), JSON.parse(raw.toString('utf8')));
      res.writeHead(out.status, { 'content-type': 'text/plain' }); res.end(out.body);
    } catch (e) {
      log('ERROR', 'ci.webhook.error', { err: String(e.message || e) });
      res.writeHead(500); res.end('error');
    }
  }).listen(Number(process.env.PORT || 8080), () => log('INFO', 'ci.controller.listening', { port: process.env.PORT || 8080 }));
  if (CFG.reconcileSec > 0) { setTimeout(maybeReconcile, 5000); setInterval(maybeReconcile, CFG.reconcileSec * 1000); }
}
