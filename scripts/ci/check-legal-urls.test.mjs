#!/usr/bin/env node
// Unit tests for scripts/ci/check-legal-urls.mjs — run with
//   node --test scripts/ci/check-legal-urls.test.mjs
// Kept out of the vitest suite on purpose (vitest.config.ts includes only src/**), mirroring
// scripts/ci/ci-notify.test.mjs: this is CI/Node code, run through the node:test runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

import { check, readAllowedBase, scanText, splitFindings, DEFAULT_TARGETS } from "./check-legal-urls.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "check-legal-urls.mjs");
const DEMO_HOST = "vatra-demo-oouyuce4fq-lm.a.run.app";
const PRODUCT_HOST = "vatra.dragoscatalin.ro";

// A minimal store listing: only the `urls` object matters to the gate.
const fixture = (host) =>
  JSON.stringify(
    {
      meta: { store: "Google Play" },
      urls: {
        $comment: "interim host is the demo hub until the product domain is live",
        privacyPolicyUrl: `https://${host}/privacy`,
        supportUrl: `https://${host}/legal`,
        marketingUrl: `https://${host}`,
        intendedDomain: `https://${PRODUCT_HOST}`,
      },
    },
    null,
    2,
  );

test("readAllowedBase: reads DEFAULT_PUBLIC_URL from config.ts when no env override", () => {
  const b = readAllowedBase(REPO_ROOT, {});
  assert.match(b.source, /config\.ts/);
  assert.match(b.base, /^https:\/\//);
  // the config default is the base; whatever it is, it is a real host
  assert.ok(b.host.length > 0);
});

test("readAllowedBase: VATRA_PUBLIC_URL wins over config.ts", () => {
  const b = readAllowedBase(REPO_ROOT, { VATRA_PUBLIC_URL: `https://${PRODUCT_HOST}/` });
  assert.equal(b.host, PRODUCT_HOST);
  assert.equal(b.base, `https://${PRODUCT_HOST}`);
  assert.equal(b.source, "VATRA_PUBLIC_URL env");
});

test("scanText: a URL on a different host is a finding, with its line number", () => {
  const text = `{\n  "urls": {\n    "privacyPolicyUrl": "https://${DEMO_HOST}/privacy"\n  }\n}`;
  const f = scanText(text, PRODUCT_HOST);
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 3);
  assert.equal(f[0].key, "privacyPolicyUrl");
  assert.equal(f[0].host, DEMO_HOST);
});

test("scanText: a URL on the base host is clean", () => {
  const text = `{\n  "urls": {\n    "privacyPolicyUrl": "https://${PRODUCT_HOST}/privacy"\n  }\n}`;
  assert.equal(scanText(text, PRODUCT_HOST).length, 0);
});

test("scanText: prose keys ($comment, intendedDomain) and non-URL keys are ignored", () => {
  const text = `{
  "$comment": "switch to https://${DEMO_HOST} once live",
  "urls": { "intendedDomain": "https://${PRODUCT_HOST}", "supportEmail": "support@dragoscatalin.ro" }
}`;
  // base = DEMO host, yet the only real URL field (intendedDomain) is prose, not a store URL → clean
  assert.equal(scanText(text, DEMO_HOST).length, 0);
});

test("check: FAILS when the base is the product domain but a store file names the demo host", () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-legal-urls-"));
  try {
    const p = join(dir, "google-play.test.json");
    writeFileSync(p, fixture(DEMO_HOST));
    const res = check({ repoRoot: dir, env: { VATRA_PUBLIC_URL: `https://${PRODUCT_HOST}` }, files: ["google-play.test.json"] });
    assert.equal(res.ok, false);
    assert.ok(res.findings.length >= 1);
    assert.ok(res.findings.every((f) => f.host === DEMO_HOST));
    assert.equal(res.base.host, PRODUCT_HOST);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("check: PASSES when the same fixture names the base (product) host", () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-legal-urls-"));
  try {
    const p = join(dir, "google-play.test.json");
    writeFileSync(p, fixture(PRODUCT_HOST));
    const res = check({ repoRoot: dir, env: { VATRA_PUBLIC_URL: `https://${PRODUCT_HOST}` }, files: ["google-play.test.json"] });
    assert.equal(res.ok, true);
    assert.equal(res.findings.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("check: a missing target is skipped, never fatal", () => {
  const res = check({ repoRoot: REPO_ROOT, env: {}, files: ["store/listing/does-not-exist.json"] });
  assert.equal(res.ok, true);
  assert.equal(res.files.length, 0);
});

test("check: the default target set is non-empty and resolves to real files", () => {
  assert.ok(DEFAULT_TARGETS.length >= 8);
  const res = check({ repoRoot: REPO_ROOT, env: {} });
  assert.ok(res.files.length >= 8, `expected >=8 store-visible files, got ${res.files.length}`);
});

// `--allow-hosts` exists for one real situation: the Microsoft/winget listings name the product
// domain while the base is still the interim demo host. Tolerated hosts must still be PRINTED, and
// every unfunded host must still fail — so the split is a pure function with its own tests.
test("splitFindings: tolerated hosts are separated, everything else keeps failing", () => {
  const findings = [
    { host: "vatra.dragoscatalin.ro", file: "a.json", line: 1 },
    { host: "evil.example.com", file: "b.json", line: 2 },
    { host: "VATRA.DRAGOSCATALIN.RO", file: "c.json", line: 3 },
  ];
  const { failing, tolerated } = splitFindings(findings, ["vatra.dragoscatalin.ro"]);
  assert.equal(tolerated.length, 2); // case-insensitive
  assert.deepEqual(
    failing.map((f) => f.file),
    ["b.json"],
  );
  assert.deepEqual(splitFindings(findings, []).failing.length, 3);
  assert.deepEqual(splitFindings(findings, []).tolerated.length, 0);
});

test("cli: --allow-hosts tolerates the product host but not a stranger host", () => {
  const dir = mkdtempSync(join(tmpdir(), "legal-urls-allow-"));
  try {
    writeFileSync(
      join(dir, "store.json"),
      // The scanner reads ONE url per line, so the fixture has to be pretty-printed: a single-line
      // JSON would only ever surface its first URL and the test would prove nothing about the second.
      JSON.stringify(
        {
          privacyPolicyUrl: "https://vatra.dragoscatalin.ro/privacy",
          supportUrl: "https://evil.example.com/support",
        },
        null,
        2,
      ),
    );
    const run = (extra) =>
      spawnSync(process.execPath, [CLI, "--files", "store.json", ...extra], {
        cwd: dir,
        env: { ...process.env, VATRA_REPO_ROOT: dir, VATRA_PUBLIC_URL: "https://vatra-demo-oouyuce4fq-lm.a.run.app" },
        encoding: "utf8",
      });

    const strict = run([]);
    assert.equal(strict.status, 1, "without the flag both findings fail");
    assert.match(strict.stderr, /vatra\.dragoscatalin\.ro/);
    assert.match(strict.stderr, /evil\.example\.com/);

    const tolerant = run(["--allow-hosts", "vatra.dragoscatalin.ro"]);
    assert.equal(tolerant.status, 1, "the stranger host must still fail");
    assert.match(tolerant.stderr, /tolerated/);
    assert.match(tolerant.stderr, /evil\.example\.com/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
