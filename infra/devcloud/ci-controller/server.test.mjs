import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifySignature, pickProfile, costUsd, vmName, appJwt, handle, PROFILES, imageFamily, imagePin, bootSecFromSerial, shouldFallback, capacityOk, rerunPath, isAbort, ownerOf, fallbackVarRequests, usesFallbackVar, FALLBACK_VAR, stockImage, startupItem, runnerLabels, labelKey, planBackfill, backfillVmName, surplusIdleRunners } from './server.mjs';

test('reconcile: labelKey ignores OS/arch labels, order and case; accepts GitHub runner label objects', () => {
  assert.equal(labelKey(['self-hosted', 'devcloud-linux-4']), 'devcloud-linux-4,self-hosted');
  assert.equal(labelKey([{ name: 'Linux' }, { name: 'X64' }, { name: 'devcloud-linux-4' }, { name: 'self-hosted' }]), 'devcloud-linux-4,self-hosted');
});

test('reconcile: planBackfill starts oldest uncovered jobs up to the free slots', () => {
  const now = Date.parse('2026-12-23T22:00:00Z');
  const L4 = ['self-hosted', 'devcloud-linux-4'];
  const jobs = [
    { id: 3, labels: L4, createdAt: '2026-12-23T21:00:00Z' },
    { id: 1, labels: L4, createdAt: '2026-12-23T19:00:00Z' },
    { id: 2, labels: ['self-hosted', 'devcloud-linux-16'], createdAt: '2026-12-23T20:00:00Z' },
    { id: 9, labels: L4, createdAt: '2026-12-21T20:00:00Z' }, // older than 24 h: GitHub fails it anyway
    { id: 8, labels: ['ubuntu-latest'], createdAt: '2026-12-23T18:00:00Z' },
  ];
  assert.deepEqual(planBackfill(jobs, [], 4, now, 24 * 3600000).map((j) => j.id), [1, 2, 3]);
  // One idle linux-4 runner covers the oldest linux-4 job; 2 free slots.
  assert.deepEqual(planBackfill(jobs, [labelKey(L4)], 2, now, 24 * 3600000).map((j) => j.id), [2, 3]);
  assert.deepEqual(planBackfill(jobs, [], 0, now, 24 * 3600000), []);
});

test('reconcile: surplusIdleRunners reaps idle runners with no queued job for their labels (cancelled before pickup)', () => {
  const now = Date.parse('2026-12-23T23:20:00Z');
  const L16 = ['self-hosted', 'devcloud-linux-16', 'devcloud-node24'];
  const L4 = ['self-hosted', 'devcloud-linux-4'];
  const idle = [
    { name: 'gha-159001995988-b96778', key: labelKey(L16), createdMs: now - 11 * 60000 }, // its job was cancelled
    { name: 'gha-1-b1', key: labelKey(L4), createdMs: now - 15 * 60000 },
    { name: 'gha-2-b1', key: labelKey(L4), createdMs: now - 2 * 60000 }, // too young: may still be booting into a job
  ];
  const jobs = [{ id: 7, labels: L4 }];
  assert.deepEqual(surplusIdleRunners(idle, jobs, now).map((r) => r.name), ['gha-159001995988-b96778']);
  // A queued linux-16 job keeps the linux-16 runner; no queued jobs at all frees every old idle runner.
  assert.deepEqual(surplusIdleRunners(idle, [...jobs, { id: 8, labels: L16 }], now), []);
  assert.deepEqual(surplusIdleRunners(idle, [], now).map((r) => r.name), ['gha-159001995988-b96778', 'gha-1-b1']);
});

test('reconcile: backfill VM name is stable within 10 minutes and a valid GCE name', () => {
  const t = Date.parse('2026-12-23T22:01:00Z');
  assert.equal(backfillVmName(123, t), backfillVmName(123, t + 8 * 60000));
  assert.notEqual(backfillVmName(123, t), backfillVmName(123, t + 10 * 60000));
  assert.match(backfillVmName(65842871234, t), /^gha-[0-9]+-b[0-9]+$/);
  assert.ok(backfillVmName(65842871234, t).length <= 63);
});

test('DC-051 windows pool: label -> Windows profile, win-desktop image, ps1 startup, windows runner labels', () => {
  const labels = ['self-hosted', 'devcloud-win-16', 'devcloud-win-desktop'];
  const p = pickProfile(labels);
  assert.equal(p.label, 'devcloud-win-16');
  assert.equal(p.os, 'windows');
  assert.equal(p.toolchain, 'win-desktop');
  assert.ok(p.vcpu >= 16 && p.memGb >= 60 && p.diskGb >= 150, JSON.stringify(p));
  assert.equal(imageFamily(p, 'codai-training'), 'projects/codai-training/global/images/family/devcloud-ci-win-desktop');
  assert.equal(stockImage(p), 'projects/windows-cloud/global/images/family/windows-2025');
  const s = { linux: 'L', windows: 'W' };
  assert.deepEqual(startupItem(p, s), { key: 'windows-startup-script-ps1', value: 'W' });
  assert.deepEqual(runnerLabels(labels, p), ['self-hosted', 'devcloud-win-16', 'devcloud-win-desktop', 'windows', 'x64']);
  // size label alone = default win-desktop; a Linux toolchain label never lands on Windows (and vice versa)
  assert.equal(pickProfile(['self-hosted', 'devcloud-win-16']).toolchain, 'win-desktop');
  assert.equal(pickProfile(['self-hosted', 'devcloud-win-16', 'devcloud-node24']).toolchain, 'win-desktop');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16', 'devcloud-win-desktop']).toolchain, 'node24');
  assert.equal(pickProfile(['devcloud-win-16', 'devcloud-win-desktop']), null);
});

test('DC-051 win-flutter pool: label -> Windows profile with the flutter toolchain image', () => {
  const labels = ['self-hosted', 'devcloud-win-flutter-16', 'devcloud-win-flutter'];
  const p = pickProfile(labels);
  assert.equal(p.label, 'devcloud-win-flutter-16');
  assert.equal(p.os, 'windows');
  assert.equal(p.toolchain, 'win-flutter');
  assert.ok(p.vcpu >= 16 && p.memGb >= 60 && p.diskGb >= 150, JSON.stringify(p));
  assert.equal(imageFamily(p, 'codai-training'), 'projects/codai-training/global/images/family/devcloud-ci-win-flutter');
  assert.equal(stockImage(p), 'projects/windows-cloud/global/images/family/windows-2025');
  assert.deepEqual(startupItem(p, { linux: 'L', windows: 'W' }), { key: 'windows-startup-script-ps1', value: 'W' });
  assert.deepEqual(runnerLabels(labels, p), ['self-hosted', 'devcloud-win-flutter-16', 'devcloud-win-flutter', 'windows', 'x64']);
  // size label alone keeps the profile's default win-flutter toolchain; a Linux label never lands on Windows
  assert.equal(pickProfile(['self-hosted', 'devcloud-win-flutter-16']).toolchain, 'win-flutter');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16', 'devcloud-win-flutter']).toolchain, 'node24');
  assert.equal(pickProfile(['devcloud-win-flutter-16', 'devcloud-win-flutter']), null);
});

test('Linux profiles keep startup-script, ubuntu stock image and linux runner labels', () => {
  const p = pickProfile(['self-hosted', 'devcloud-linux-16']);
  assert.equal(p.os, undefined);
  assert.equal(stockImage(p), 'projects/ubuntu-os-cloud/global/images/family/ubuntu-2404-lts-amd64');
  assert.deepEqual(startupItem(p, { linux: 'L', windows: 'W' }), { key: 'startup-script', value: 'L' });
  assert.deepEqual(runnerLabels(['self-hosted', 'devcloud-linux-16'], p), ['self-hosted', 'devcloud-linux-16', 'linux', 'x64']);
  assert.deepEqual(runnerLabels(['devcloud-dependabot'], pickProfile(['devcloud-dependabot'])), ['devcloud-dependabot', 'linux', 'x64']);
});

test('Windows cost includes the per-vCPU licence on Spot', () => {
  const w = PROFILES['devcloud-win-16'];
  const l = { ...w, os: undefined };
  const lic = costUsd(w, 'SPOT', 3600) - costUsd(l, 'SPOT', 3600);
  assert.ok(Math.abs(lic - 16 * 0.046) < 1e-5, `licence ${lic}`);
});

test('fallback variable: PATCH existing, POST creates, only for opted-in repos', () => {
  const { patch, create } = fallbackVarRequests(1);
  assert.equal(FALLBACK_VAR, 'DEVCLOUD_FALLBACK');
  assert.deepEqual(patch, ['PATCH', '/actions/variables/DEVCLOUD_FALLBACK', { name: 'DEVCLOUD_FALLBACK', value: '1' }]);
  assert.deepEqual(create, ['POST', '/actions/variables', { name: 'DEVCLOUD_FALLBACK', value: '1' }]);
  assert.equal(fallbackVarRequests('0').patch[2].value, '0');
  assert.equal(usesFallbackVar('brivio-ro/brivio', ['brivio-ro/brivio']), true);
  assert.equal(usesFallbackVar('codai-ro/codai-cc', ['brivio-ro/brivio']), false);
  assert.equal(usesFallbackVar('brivio-ro/brivio', []), false);
});

test('ownerOf takes the installation owner from the job repo (multi-org)', () => {
  assert.equal(ownerOf('brivio-ro/brivio'), 'brivio-ro');
  assert.equal(ownerOf('codai-ro/codai-cc'), 'codai-ro');
  assert.equal(ownerOf('', 'codai-ro'), 'codai-ro');
  assert.equal(ownerOf(undefined, 'x'), 'x');
});

test('verifySignature accepts the GitHub HMAC and rejects tampering', () => {
  const raw = Buffer.from('{"a":1}');
  const sig = 'sha256=' + crypto.createHmac('sha256', 's3cret').update(raw).digest('hex');
  assert.equal(verifySignature('s3cret', raw, sig), true);
  assert.equal(verifySignature('s3cret', Buffer.from('{"a":2}'), sig), false);
  assert.equal(verifySignature('other', raw, sig), false);
  assert.equal(verifySignature('s3cret', raw, undefined), false);
  assert.equal(verifySignature('s3cret', raw, 'sha1=abc'), false);
  assert.equal(verifySignature('', raw, sig), false);
});

test('pickProfile needs self-hosted plus a devcloud label', () => {
  assert.equal(pickProfile(['ubuntu-latest']), null);
  assert.equal(pickProfile(['devcloud-linux-16']), null);
  assert.equal(pickProfile(['self-hosted', 'linux']), null);
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16']).machine, 'n2-standard-16');
  assert.equal(pickProfile(['Self-Hosted', 'DEVCLOUD-LINUX-32']).machine, 'n2-custom-32-65536');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-4']).machine, 'n2-standard-4');
  assert.ok(pickProfile(['self-hosted', 'devcloud-linux-4']).memGb >= 8, 'linux-4 needs >= 8 GB (knip OOM on 4 GB)');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-4', 'devcloud-android-jdk21']).toolchain, 'android-jdk21');
});

test('pickProfile serves Dependabot labeled-runner jobs (single custom label) on the small VM', () => {
  assert.equal(pickProfile(['devcloud-dependabot']).machine, 'n2-standard-4');
  assert.equal(pickProfile(['DEVCLOUD-DEPENDABOT']).toolchain, 'node24');
  assert.equal(pickProfile(['dependabot']), null);
  assert.equal(pickProfile(['devcloud-dependabot', 'ubuntu-latest']), null);
});

test('pickProfile picks the toolchain image family from an extra label', () => {
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16']).toolchain, 'node24');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16', 'devcloud-android-jdk21']).toolchain, 'android-jdk21');
  // DC-047: Windows cross builds (cargo-xwin + NSIS + jsign) run on Linux.
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16', 'devcloud-rust-tauri-win']).toolchain, 'rust-tauri-win');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-16', 'devcloud-rust-tauri-linux']).toolchain, 'rust-tauri-linux');
  assert.equal(pickProfile(['self-hosted', 'devcloud-linux-32', 'devcloud-unknown']).toolchain, 'node24');
  assert.equal(imageFamily({ toolchain: 'flutter' }, 'p'), 'projects/p/global/images/family/devcloud-ci-flutter');
});

test('DC-071 image pin: a baked VM records the concrete bake, a stock VM is distinguishable', () => {
  // `GET .../images/family/x` answers with the concrete image: the body names the bake that will run.
  const baked = imagePin({
    name: 'devcloud-ci-win-flutter-202611250326',
    family: 'devcloud-ci-win-flutter',
    selfLink: 'https://www.googleapis.com/compute/v1/projects/codai-training/global/images/devcloud-ci-win-flutter-202611250326',
  });
  assert.deepEqual(baked, { project: 'codai-training', family: 'devcloud-ci-win-flutter', version: 'devcloud-ci-win-flutter-202611250326', stock: false, label: 'devcloud-ci-win-flutter-202611250326' });

  // No family image READY yet -> the boot uses the stock image, and the record must say so.
  const stock = imagePin('projects/windows-cloud/global/images/family/windows-2025');
  assert.equal(stock.stock, true);
  assert.equal(stock.family, 'windows-2025');
  assert.notEqual(stock.label, baked.label);
  assert.equal(imagePin(stockImage({ os: 'windows' })).stock, true);

  // A family URL alone still yields the family (the version comes from the API body).
  const fromUrl = imagePin('projects/codai-training/global/images/family/devcloud-ci-node24');
  assert.equal(fromUrl.family, 'devcloud-ci-node24');
  assert.equal(fromUrl.version, null);

  // The label must survive GCE's rules even for an odd version string.
  assert.equal(imagePin('projects/p/global/images/Core.OS_1.2.3').label, 'core-os_1-2-3');
  assert.equal(imagePin('').label, 'unknown');
});

test('bootSecFromSerial reads the runner-online marker', () => {
  assert.equal(bootSecFromSerial('x\n::image {}\n::runner-online 23s\n'), 23);
  assert.equal(bootSecFromSerial('no marker'), null);
  assert.equal(bootSecFromSerial(undefined), null);
});

test('shouldFallback only on the first attempt and only for capacity/preemption', () => {
  assert.equal(shouldFallback({ run_attempt: 1 }, 'no-capacity'), true);
  assert.equal(shouldFallback({}, 'preempted'), true);
  assert.equal(shouldFallback({ run_attempt: 2 }, 'no-capacity'), false);
  assert.equal(shouldFallback({ run_attempt: 1 }, 'job-failed'), false);
  assert.equal(shouldFallback(null, 'no-capacity'), false);
});

test('fallback re-runs the whole run so the gate job re-decides the runner', () => {
  assert.equal(rerunPath(42), '/actions/runs/42/rerun');
  assert.doesNotMatch(rerunPath(42), /failed/);
});

test('isAbort recognises a fetch timeout so the op wait keeps waiting', async () => {
  const e = await fetch('http://10.255.255.1/', { signal: AbortSignal.timeout(1) }).catch((x) => x);
  assert.equal(isAbort(e), true);
  assert.equal(isAbort(new Error('boom')), false);
  assert.equal(isAbort(undefined), false);
});

test('capacityOk is false only for a recent unrecovered failure', () => {
  const now = 10_000_000;
  assert.equal(capacityOk({ lastFailAt: 0, lastOkAt: 0 }, now, 30), true);
  assert.equal(capacityOk({ lastFailAt: now - 60_000, lastOkAt: 0 }, now, 30), false);
  assert.equal(capacityOk({ lastFailAt: now - 60_000, lastOkAt: now - 1000 }, now, 30), true);
  assert.equal(capacityOk({ lastFailAt: now - 31 * 60_000, lastOkAt: 0 }, now, 30), true);
});

test('costUsd scales with time and is cheaper on Spot', () => {
  const p = PROFILES['devcloud-linux-16'];
  assert.equal(costUsd(p, 'SPOT', 0), 0);
  const spot = costUsd(p, 'SPOT', 3600), std = costUsd(p, 'STANDARD', 3600);
  assert.ok(spot > 0.2 && spot < 0.5, `spot ${spot}`);
  assert.ok(std > spot * 2, `std ${std}`);
  assert.ok(Math.abs(costUsd(p, 'SPOT', 1800) - spot / 2) < 1e-5);
});

test('vmName is a valid GCE name', () => {
  assert.match(vmName(114430954977), /^gha-[0-9]+$/);
});

test('appJwt is RS256 and verifies with the public key', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const jwt = appJwt(123, pem, 1_700_000_000);
  const [h, b, s] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'RS256');
  assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url')), { iat: 1_699_999_940, exp: 1_700_000_540, iss: '123' });
  assert.equal(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${b}`), publicKey, Buffer.from(s, 'base64url')), true);
});

test('handle ignores foreign repos, non-devcloud jobs and other events', async () => {
  assert.equal((await handle('ping', {})).status, 200);
  assert.equal((await handle('push', {})).body, 'ignored event');
  const job = (labels, repo = 'codai-ro/codai-cc') => ({ action: 'in_progress', repository: { full_name: repo }, workflow_job: { id: 1, labels } });
  assert.equal((await handle('workflow_job', job(['self-hosted', 'devcloud-linux-16'], 'evil/repo'))).body, 'repo not allowed');
  assert.equal((await handle('workflow_job', job(['ubuntu-latest']))).body, 'not a devcloud job');
});

import { test as t2 } from 'node:test';
import assert2 from 'node:assert/strict';
import { planBackfill as pb2, eventRank as er2 } from './server.mjs';

t2('planBackfill serves PR runs before push and scheduled runs, oldest first within a class', () => {
  const now = Date.parse('2026-12-23T22:00:00Z');
  const L = ['self-hosted', 'devcloud-linux-4'];
  const jobs = [
    { id: 1, labels: L, createdAt: '2026-12-23T10:00:00Z', event: 'schedule' },
    { id: 2, labels: L, createdAt: '2026-12-23T12:00:00Z', event: 'push' },
    { id: 3, labels: L, createdAt: '2026-12-23T21:00:00Z', event: 'pull_request' },
    { id: 4, labels: L, createdAt: '2026-12-23T20:00:00Z', event: 'pull_request' },
  ];
  assert2.deepEqual(pb2(jobs, [], 3, now).map((j) => j.id), [4, 3, 2]);
  assert2.deepEqual(pb2(jobs, [], 10, now).map((j) => j.id), [4, 3, 2, 1]);
  assert2.equal(er2(undefined), 1);
});

import { test as t3 } from 'node:test';
import assert3 from 'node:assert/strict';
import { planBackfill as pb3, vcpuOf as vc3, PROFILES as P3 } from './server.mjs';

t3('vcpuOf parses predefined and custom machine types', () => {
  assert3.equal(vc3('n2-highcpu-4'), 4);
  assert3.equal(vc3('zones/europe-west4-a/machineTypes/n2-standard-16'), 16);
  assert3.equal(vc3('https://x/zones/z/machineTypes/n2-custom-32-65536'), 32);
  for (const p of Object.values(P3)) assert3.equal(vc3(p.machine), p.vcpu, p.machine);
});

t3('planBackfill respects the vCPU budget and lets a big head-of-line job wait', () => {
  const now = Date.parse('2026-12-23T22:00:00Z');
  const S = ['self-hosted', 'devcloud-linux-4'];
  const B = ['self-hosted', 'devcloud-linux-32'];
  const jobs = [
    { id: 1, labels: S, createdAt: '2026-12-23T20:00:00Z', event: 'push' },
    { id: 2, labels: B, createdAt: '2026-12-23T20:30:00Z', event: 'push' },
    { id: 3, labels: S, createdAt: '2026-12-23T21:00:00Z', event: 'push' },
  ];
  assert3.deepEqual(pb3(jobs, [], 8, now, undefined, 32, 32).map((j) => j.id), [1]);
  assert3.deepEqual(pb3(jobs, [], 8, now, undefined, 4, 32).map((j) => j.id), [1]);
  assert3.deepEqual(pb3([jobs[1], jobs[2]], [], 8, now, undefined, 32, 32).map((j) => j.id), [2]);
  assert3.deepEqual(pb3(jobs, [], 8, now, undefined, 32, 16).map((j) => j.id), [1, 3]);
});

import { test as t4 } from 'node:test';
import assert4 from 'node:assert/strict';
import { planBackfill as pb4, ssdGbOf as sg4, liveSsdGb as ls4, costUsd as cu4, PROFILES as P4 } from './server.mjs';

t4('SSD accounting: linux-4 on pd-standard holds no SSD; VM label wins, legacy VMs count all disk', () => {
  assert4.equal(P4['devcloud-linux-4'].diskType, 'pd-standard');
  assert4.equal(sg4(P4['devcloud-linux-4']), 0);
  assert4.equal(sg4(P4['devcloud-win-16']), 150);
  assert4.equal(ls4({ labels: { ssdgb: '150' }, disks: [{ diskSizeGb: '150' }] }), 150);
  assert4.equal(ls4({ labels: { ssdgb: '0' }, disks: [{ diskSizeGb: '50' }] }), 0);
  assert4.equal(ls4({ disks: [{ diskSizeGb: '50' }] }), 50);
  const hdd = cu4(P4['devcloud-linux-4'], 'SPOT', 3600), ssd = cu4({ ...P4['devcloud-linux-4'], diskType: 'pd-balanced' }, 'SPOT', 3600);
  assert4.ok(hdd < ssd, `${hdd} < ${ssd}`);
});

t4('planBackfill respects the SSD budget: big SSD job waits at head of line, never-fitting job is skipped', () => {
  const now = Date.parse('2026-12-23T22:00:00Z');
  const S = ['self-hosted', 'devcloud-linux-4'];
  const W = ['self-hosted', 'devcloud-win-16'];
  const jobs = [
    { id: 1, labels: S, createdAt: '2026-12-23T20:00:00Z', event: 'push' },
    { id: 2, labels: W, createdAt: '2026-12-23T20:30:00Z', event: 'push' },
    { id: 3, labels: S, createdAt: '2026-12-23T21:00:00Z', event: 'push' },
  ];
  assert4.deepEqual(pb4(jobs, [], 8, now, undefined, 32, 32, 100, 250).map((j) => j.id), [1]);
  assert4.deepEqual(pb4(jobs, [], 8, now, undefined, 32, 32, 150, 250).map((j) => j.id), [1, 2, 3]);
  assert4.deepEqual(pb4(jobs, [], 8, now, undefined, 32, 32, 100, 100).map((j) => j.id), [1, 3]);
});

import { test as t5 } from 'node:test';
import assert5 from 'node:assert/strict';
import fs5 from 'node:fs';
import path5 from 'node:path';
import { spawnSync as spawn5 } from 'node:child_process';
import { fileURLToPath as f2p5 } from 'node:url';
import { planBackfill as pb5, CFG as CFG5 } from './server.mjs';

const NOW5 = Date.parse('2026-12-24T00:00:00Z');
const L5 = ['self-hosted', 'devcloud-linux-4'];
const JOBS5 = [
  { id: 1, labels: L5, createdAt: '2026-12-23T10:00:00Z', event: 'pull_request' },
  { id: 2, labels: L5, createdAt: '2026-12-23T11:00:00Z', event: 'pull_request' },
  { id: 159046480537, labels: L5, createdAt: '2026-12-23T23:49:00Z', event: 'schedule' },
];
const plan5 = (jobs, free, priority) => pb5(jobs, [], free, NOW5, 24 * 3600000, Infinity, 32, Infinity, 250, priority).map((j) => j.id);

t5('PRIORITY_JOBS: a named job jumps ahead of older and higher-ranked jobs', () => {
  assert5.deepEqual(plan5(JOBS5, 1, ['159046480537']), [159046480537]);
  assert5.deepEqual(plan5(JOBS5, 3, ['159046480537']), [159046480537, 1, 2]);
  // numeric ids from the API and string ids from the env compare equal
  assert5.deepEqual(plan5(JOBS5, 1, [2]), [2]);
  // other filters still apply to a priority job: too old, or not a devcloud job -> skipped
  const old = { id: 7, labels: L5, createdAt: '2026-12-22T00:00:00Z', event: 'pull_request' };
  const hosted = { id: 8, labels: ['ubuntu-latest'], createdAt: '2026-12-23T12:00:00Z', event: 'pull_request' };
  assert5.deepEqual(plan5([...JOBS5, old, hosted], 1, ['7', '8']), [1]);
});

t5('PRIORITY_JOBS: unknown ids are ignored', () => {
  assert5.deepEqual(plan5(JOBS5, 3, ['999', '42']), [1, 2, 159046480537]);
});

t5('PRIORITY_JOBS: empty = the old order', () => {
  assert5.deepEqual(plan5(JOBS5, 3, []), [1, 2, 159046480537]);
  if (process.env.PRIORITY_JOBS === undefined) {
    assert5.deepEqual(CFG5.priorityJobs, []);
    assert5.deepEqual(pb5(JOBS5, [], 3, NOW5, 24 * 3600000).map((j) => j.id), [1, 2, 159046480537]);
  }
});

t5('runner-startup.sh exports PATH from .path before ./run.sh', (t) => {
  const here = path5.dirname(f2p5(import.meta.url));
  const src = fs5.readFileSync(path5.join(here, 'runner-startup.sh'), 'utf8');
  const line = src.split(/\r?\n/).find((l) => l.includes('./run.sh --jitconfig'));
  assert5.ok(line, 'startup line with ./run.sh');
  const m = line.match(/if \[ -s \.path \]; then export PATH=\\"\\\$\(paste -sd: \.path\)\\"; fi;/);
  assert5.ok(m, `PATH export missing in: ${line}`);
  assert5.ok(m.index < line.indexOf('./run.sh'), 'PATH export must precede ./run.sh');

  const probe = spawn5('bash', ['-c', 'echo ok'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0 || probe.stdout.trim() !== 'ok') { t.skip('bash not available'); return; }
  // the snippet as bash sees it inside the double-quoted bash -c
  const snippet = m[0].replace(/\\"/g, '"').replace(/\\\$/g, '$');
  const script = [
    'set -e',
    'T=$(mktemp -d); cd "$T"',
    `run() { ( PATH=/usr/bin:/bin; ${snippet} printf '%s\\n' "$PATH" ); }`,
    'printf \'%s\\n\' "$HOME/.local/bin" /usr/bin /bin > .path; echo "lines=$(run)"',
    'printf \'%s\\n\' "$HOME/.local/bin:/usr/bin:/bin" > .path; echo "colon=$(run)"',
    'rm -f .path; echo "missing=$(run)"',
    'cd /; rm -rf "$T"',
    '',
  ].join('\n'); // LF only
  const r = spawn5('bash', ['-s'], { input: script, encoding: 'utf8' });
  if (r.error || (r.status !== 0 && !r.stdout)) { t.skip(`bash exec failed: ${r.error || r.stderr}`); return; }
  assert5.equal(r.status, 0, r.stderr);
  const out = Object.fromEntries(r.stdout.trim().split(/\r?\n/).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  for (const k of ['lines', 'colon']) {
    assert5.match(out[k], /\/\.local\/bin:\/usr\/bin:\/bin$/, `${k}: ${out[k]}`);
    assert5.ok(out[k].split(':').some((d) => d.endsWith('/.local/bin')), `${k}: ~/.local/bin on PATH`);
  }
  assert5.equal(out.missing, '/usr/bin:/bin');
});

import { test as t6 } from 'node:test';
import assert6 from 'node:assert/strict';
import crypto6 from 'node:crypto';
import { onQueued as onQueued6, reconcile as reconcile6, CFG as CFG6, vcpuOf as vcpuOf6 } from './server.mjs';

// GCE + GitHub + GCS behind global fetch. Every call takes a few ms like the real APIs, jitconfig (the slow step in
// production too) longer than a whole launch decision; an instance is listed from the moment its insert is accepted.
// peakVcpu = most vCPU ever held by live gha-* VMs at once.
let pem6;
function fakeCloud6({ jobs = [], jitFail = false, insertFail = false, jitMs = 40, zoneMs = {}, runStatus = 'queued', padRuns = 0 } = {}) {
  pem6 ??= crypto6.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const cloud = { vms: new Map(), created: [], peakVcpu: 0 };
  const objects = new Map();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  let op = 0, runnerId = 0;
  cloud.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    const method = (init.method || 'GET').toUpperCase();
    let m;
    if (url.startsWith('http://metadata.google.internal/')) return json(200, { access_token: 'gcp', expires_in: 3600 });
    if ((m = /secretmanager\.googleapis\.com\/v1\/projects\/[^/]+\/secrets\/([^/]+)\/versions/.exec(url))) {
      const v = m[1].endsWith('app-key') ? pem6 : m[1].endsWith('app-id') ? '123' : 'hook';
      return json(200, { payload: { data: Buffer.from(v).toString('base64') } });
    }
    if ((m = /storage\.googleapis\.com\/upload\/storage\/v1\/b\/[^/]+\/o\?uploadType=media&name=([^&]+)/.exec(url))) { objects.set(decodeURIComponent(m[1]), JSON.parse(init.body)); return json(200, {}); }
    if ((m = /storage\.googleapis\.com\/storage\/v1\/b\/[^/]+\/o\/([^?]+)\?alt=media/.exec(url))) { const o = objects.get(decodeURIComponent(m[1])); return o ? json(200, o) : json(404, {}); }
    if (/\/global\/images\/family\//.test(url)) { await sleep(5); return json(200, { selfLink: 'https://compute.googleapis.com/compute/v1/projects/codai-training/global/images/devcloud-ci-node24-v1', family: 'devcloud-ci-node24', name: 'devcloud-ci-node24-v1' }); }
    if ((m = /\/zones\/([^/]+)\/instances\?filter=/.exec(url))) { await sleep(zoneMs[m[1]] ?? 5); return json(200, { items: [...cloud.vms.values()].filter((v) => v.zone === m[1]) }); }
    if ((m = /\/zones\/([^/]+)\/instances$/.exec(url)) && method === 'POST') {
      await sleep(5);
      if (insertFail) return json(403, { error: { message: 'Quota N2_CPUS exceeded' } });
      const b = JSON.parse(init.body);
      if (cloud.vms.has(b.name)) return json(409, { error: { message: 'exists' } });
      cloud.vms.set(b.name, { name: b.name, zone: m[1], status: 'PROVISIONING', creationTimestamp: new Date().toISOString(), machineType: b.machineType, labels: b.labels, disks: [{ diskSizeGb: b.disks[0].initializeParams.diskSizeGb }] });
      cloud.created.push(b.name);
      cloud.peakVcpu = Math.max(cloud.peakVcpu, [...cloud.vms.values()].reduce((s, v) => s + vcpuOf6(v.machineType), 0));
      return json(200, { name: `op-${++op}` });
    }
    if (/\/operations\/[^/]+\/wait$/.test(url)) { await sleep(5); return json(200, { status: 'DONE' }); }
    if ((m = /\/zones\/([^/]+)\/instances\/([^/?]+)$/.exec(url))) {
      if (method === 'DELETE') { cloud.vms.delete(m[2]); return json(200, {}); }
      return cloud.vms.has(m[2]) ? json(200, cloud.vms.get(m[2])) : json(404, {});
    }
    if (/api\.github\.com\/orgs\/[^/]+\/installation$/.test(url)) return json(200, { id: 7 });
    if (/api\.github\.com\/app\/installations\/7\/access_tokens$/.test(url)) return json(201, { token: 'gh', expires_at: new Date(Date.now() + 3600000).toISOString() });
    if (/\/actions\/runners\/generate-jitconfig$/.test(url)) { await sleep(jitMs); return jitFail ? json(500, { message: 'boom' }) : json(201, { encoded_jit_config: 'cfg', runner: { id: ++runnerId } }); }
    if (method === 'DELETE' && /\/actions\/runners\/\d+$/.test(url)) return json(204, null);
    if (/\/orgs\/[^/]+\/actions\/runners\?/.test(url)) { await sleep(25); return json(200, { runners: [] }); }
    // The run holding `jobs` is listed under `runStatus` only, after `padRuns` runs with no devcloud job; GitHub pages
    // the listing (per_page, page), so a run past the first page is only seen by a caller that pages.
    if ((m = /\/repos\/[^/]+\/[^/]+\/actions\/runs\?status=(\w+)(?:&per_page=(\d+))?(?:&page=(\d+))?/.exec(url))) {
      await sleep(25);
      const per = Number(m[2] || 30), page = Number(m[3] || 1);
      const all = m[1] === runStatus && jobs.length ? [...Array.from({ length: padRuns }, (_, i) => ({ id: 1000 + i, run_attempt: 1, event: 'push' })), { id: 1, run_attempt: 1, event: 'push' }] : [];
      return json(200, { total_count: all.length, workflow_runs: all.slice((page - 1) * per, page * per) });
    }
    if ((m = /\/actions\/runs\/(\d+)\/attempts\/1\/jobs\?/.exec(url))) { await sleep(25); return json(200, { jobs: m[1] !== '1' ? [] : jobs.map((j, i) => ({ status: 'queued', run_id: 1, run_attempt: 1, name: `job-${j.id}`, created_at: new Date(Date.now() - (60 - i) * 60000).toISOString(), ...j })) }); }
    throw new Error(`fakeCloud6: unexpected ${method} ${url}`);
  };
  return cloud;
}

async function withCloud6(opts, fn) {
  const cloud = fakeCloud6(opts);
  const saved = { fetch: globalThis.fetch, log: console.log, cfg: { ...CFG6 } };
  cloud.logs = [];
  globalThis.fetch = cloud.fetch;
  console.log = (s) => { try { cloud.logs.push(JSON.parse(s)); } catch { cloud.logs.push(s); } };
  // The production budget of 2026-12-26 (MAX_RUNNERS=7, MAX_VCPU=16); reconcile only when the test calls it.
  Object.assign(CFG6, { maxRunners: 7, maxVcpu: 16, maxSsdGb: 250, allowRepos: ['codai-ro/codai-cc'], reconcileSec: 0, priorityJobs: [] });
  try { return await fn(cloud); } finally { globalThis.fetch = saved.fetch; console.log = saved.log; Object.assign(CFG6, saved.cfg); }
}

const L4_6 = ['self-hosted', 'devcloud-linux-4'];
const L16_6 = ['self-hosted', 'devcloud-linux-16'];
const queued6 = (id, labels) => ({ action: 'queued', repository: { full_name: 'codai-ro/codai-cc' }, workflow_job: { id, run_id: 1, run_attempt: 1, name: `job-${id}`, labels } });

t6('launch budget: concurrent queued webhooks and a reconcile pass never hold more than MAX_VCPU', async () => {
  // 2026-12-26 15:28Z, MAX_VCPU=16: 3 x n2-standard-16 + 2 x n2-standard-4 = 56 vCPU live; every launch read the
  // same liveVms() before any of the creates was listed.
  const jobs = [105, 106].map((id) => ({ id, labels: L16_6 })).concat([101, 102, 103, 104].map((id) => ({ id, labels: L4_6 })));
  await withCloud6({ jobs }, async (cloud) => {
    await Promise.all([reconcile6(), ...jobs.map((j) => onQueued6(queued6(j.id, j.labels)))]);
    assert6.ok(cloud.peakVcpu <= 16, `peak ${cloud.peakVcpu} vCPU > MAX_VCPU 16; created ${cloud.created.join(' ')}`);
    assert6.deepEqual(cloud.created, ['gha-105']);
  });
});

t6('launch budget: reconcile does not start a second VM for a job whose webhook create is in flight', async () => {
  await withCloud6({ jobs: [{ id: 301, labels: L4_6 }] }, async (cloud) => {
    await Promise.all([reconcile6(), onQueued6(queued6(301, L4_6))]);
    assert6.deepEqual(cloud.created, ['gha-301']);
  });
});

t6('launch budget: a launch that ends while the next decision is still listing keeps its budget', async () => {
  // europe-west4-b answers slowly: the second decision reads zone a before the first VM exists there and finishes its
  // listing after that launch is over, so neither its list nor an in-flight reservation shows the first VM.
  await withCloud6({ zoneMs: { 'europe-west4-b': 300 } }, async (cloud) => {
    await Promise.all([onQueued6(queued6(401, L16_6)), onQueued6(queued6(402, L16_6))]);
    assert6.deepEqual(cloud.created, ['gha-401']);
    assert6.ok(cloud.logs.some((l) => l.msg === 'ci.queued.deferred' && l.job === 402), 'job 402 waits for the budget');
  });
});

t6('launch budget: a failed launch gives its reservation back', async () => {
  await withCloud6({ jitFail: true }, async () => {
    await assert6.rejects(onQueued6(queued6(201, L16_6)), /jitconfig 500/);
  });
  // reconcile plans two jobs; the first create finds no capacity, so the second is never launched
  await withCloud6({ jobs: [{ id: 202, labels: L4_6 }, { id: 203, labels: L4_6 }], insertFail: true }, async (cloud) => {
    await reconcile6();
    assert6.deepEqual(cloud.created, []);
    assert6.ok(cloud.logs.some((l) => l.msg === 'ci.reconcile.launch.failed'), 'the no-capacity launch was logged');
  });
  // a 16-vCPU job needs the whole budget: any reservation left behind would defer it
  await withCloud6({}, async (cloud) => {
    await onQueued6(queued6(204, L16_6));
    assert6.deepEqual(cloud.created, ['gha-204']);
  });
});

const LWIN_6 = ['self-hosted', 'devcloud-win-16', 'devcloud-win-desktop'];

t6('reconcile: a queued job in a run GitHub reports as "pending" is backfilled', async () => {
  // 2026-12-27 15:32Z: run 52120575895 was "pending" while its windows-compatibility job (devcloud-win-16) was queued.
  // The reconcile listed only queued + in_progress runs, so after the job's one webhook was deferred (budget full)
  // nothing ever started it and the Windows pool sat empty for hours.
  await withCloud6({ jobs: [{ id: 161196783163, labels: LWIN_6 }], runStatus: 'pending' }, async (cloud) => {
    await reconcile6();
    assert6.equal(cloud.created.length, 1, `created: ${cloud.created.join(' ') || '(none)'}`);
    assert6.match(cloud.created[0], /^gha-161196783163-b\d+$/);
  });
});

t6('reconcile: a queued run past the first page of 100 is backfilled', async () => {
  await withCloud6({ jobs: [{ id: 777, labels: L4_6 }], padRuns: 100 }, async (cloud) => {
    await reconcile6();
    assert6.deepEqual(cloud.created.map((n) => n.replace(/-b\d+$/, '')), ['gha-777']);
  });
});
