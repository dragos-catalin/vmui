#!/usr/bin/env node
// Unit tests for scripts/ci/ci-notify.mjs — run with `node --test scripts/ci/ci-notify.test.mjs`.
// Kept out of the vitest suite on purpose (vitest.config.ts includes only src/**): ci-notify is
// CI/Node code, and the family convention runs its notifier test through the node:test runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildEmail, decide, run, targets } from "./ci-notify.mjs";

// A green-ish watcher report; override any field.
const report = (over = {}) => ({
  checkedAt: "2026-12-13T00:00:00.000Z",
  play: {
    id: "ro.vatra.home",
    url: "https://play.google.com/store/apps/details?id=ro.vatra.home",
    status: 404,
    nameFound: false,
    verdict: "NOT_LIVE",
    error: null,
  },
  apple: [
    {
      bundleId: "ro.vatra.home",
      country: "us",
      url: "https://itunes.apple.com/lookup?bundleId=ro.vatra.home&country=us",
      status: 200,
      resultCount: 0,
      verdict: "NOT_LIVE",
      error: null,
    },
  ],
  legal: [
    {
      name: "demo /privacy",
      url: "https://x/privacy",
      attempts: [
        { status: 200, ok: true },
        { status: 200, ok: true },
      ],
      reachable: true,
      error: null,
    },
  ],
  ...over,
});

const LIVE_PLAY = report({ play: { ...report().play, status: 200, nameFound: true, verdict: "LIVE" } });
const DOWN_LEGAL = report({
  legal: [
    { name: "demo /privacy", url: "https://x/privacy", attempts: [{ status: 503, ok: false }], reachable: true, error: null },
  ],
});
const ERR_LEGAL = report({
  legal: [
    { name: "product /privacy", url: "https://y/privacy", attempts: [{ status: null, ok: false, error: "fetch failed" }], reachable: false, error: "fetch failed" },
  ],
});

test("targets: maps stores and legal URLs to states", () => {
  const t = targets(DOWN_LEGAL);
  assert.equal(t["google-play"].state, "NOT_LIVE");
  assert.equal(t["apple:us"].state, "NOT_LIVE");
  assert.equal(t["legal:demo /privacy"].state, "DOWN");
  assert.equal(targets(ERR_LEGAL)["legal:product /privacy"].state, "ERROR");
  assert.deepEqual(targets(null), {});
});

test("decide: first run seeds silently even when a listing is already LIVE", () => {
  const d = decide(LIVE_PLAY, null, {});
  assert.equal(d.kind, null);
  assert.equal(d.live.length, 0);
  assert.equal(d.notified["google-play"], "LIVE");
});

test("decide: NOT_LIVE -> LIVE mails a 'live' alert", () => {
  const d = decide(LIVE_PLAY, report(), {});
  assert.equal(d.kind, "live");
  assert.equal(d.live.length, 1);
  assert.equal(d.changes[0].from, "NOT_LIVE");
  assert.equal(d.changes[0].to, "LIVE");
});

test("decide: LIVE -> NOT_LIVE mails an 'unlive' alert", () => {
  const d = decide(report(), LIVE_PLAY, {});
  assert.equal(d.kind, "unlive");
  assert.equal(d.unlived.length, 1);
  assert.equal(d.notified["google-play"], "NOT_LIVE");
});

test("decide: a single fresh error stays quiet", () => {
  const d = decide(ERR_LEGAL, report({ legal: [] }), {});
  assert.equal(d.kind, null);
  assert.equal(d.errors.length, 0);
  assert.equal(d.notified["legal:product /privacy"], "ERR_ONCE");
});

test("decide: a repeated error mails ONCE, then stays quiet", () => {
  const first = decide(ERR_LEGAL, ERR_LEGAL, { "legal:product /privacy": "ERR_ONCE" });
  assert.equal(first.kind, "error");
  assert.equal(first.errors.length, 1);
  assert.equal(first.notified["legal:product /privacy"], "ERR_ALERTED");

  const again = decide(ERR_LEGAL, ERR_LEGAL, first.notified);
  assert.equal(again.kind, null);
  assert.equal(again.errors.length, 0);
});

test("decide: a store error that clears to LIVE mails a 'live' alert", () => {
  const errored = report({
    play: { ...report().play, status: null, verdict: "ERROR", error: "fetch failed", unexpected: true },
  });
  const d = decide(LIVE_PLAY, errored, { "google-play": "ERR_ALERTED" });
  assert.equal(d.kind, "live");
  assert.equal(d.notified["google-play"], "LIVE");
});

test("decide: a legal error that clears to UP refreshes the marker, silent", () => {
  const errored = report({
    legal: [
      { name: "product /privacy", url: "https://y/privacy", attempts: [{ status: null, ok: false }], reachable: false, error: "fetch failed" },
    ],
  });
  const cleared = report({
    legal: [{ name: "product /privacy", url: "https://y/privacy", attempts: [{ status: 200, ok: true }], reachable: true, error: null }],
  });
  const d = decide(cleared, errored, { "legal:product /privacy": "ERR_ALERTED" });
  assert.equal(d.kind, null); // UP is neither LIVE nor an error
  assert.equal(d.notified["legal:product /privacy"], "UP");
});

test("decide: no change mails nothing", () => {
  assert.equal(decide(report(), report(), {}).kind, null);
});

test("buildEmail: names the change, links the store page, carries a Romanian line", () => {
  const d = decide(LIVE_PLAY, report(), {});
  const mail = buildEmail(d, "https://example.test/run/1");
  assert.match(mail.subject, /is LIVE/);
  assert.match(mail.text, /NOT_LIVE -> LIVE/);
  assert.match(mail.text, /play\.google\.com\/store\/apps\/details\?id=ro\.vatra\.home/);
  assert.match(mail.text, /^RO: .*LIVE/m);
  assert.match(mail.html, /<a href="/);
});

test("run: first run seeds the state (nothing to mail)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-ci-notify-"));
  try {
    const current = join(dir, "current.json");
    const state = join(dir, "state.json");
    writeFileSync(current, JSON.stringify(LIVE_PLAY));
    const out = await run({ CURRENT: current, STATE: state }, globalThis.fetch, () => {});
    assert.equal(out.kind, null);
    assert.equal(JSON.parse(readFileSync(state, "utf8")).notified["google-play"], "LIVE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run: a wanted alert with no key is reported and NOT consumed (retried next run)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-ci-notify-"));
  try {
    const current = join(dir, "current.json");
    const state = join(dir, "state.json");
    writeFileSync(state, JSON.stringify({ report: LIVE_PLAY, notified: { "google-play": "LIVE" } }));
    writeFileSync(current, JSON.stringify(report())); // LIVE -> NOT_LIVE

    const out = await run({ CURRENT: current, STATE: state }, globalThis.fetch, () => {});
    assert.equal(out.kind, "unlive");
    assert.equal(out.mailed, false);
    assert.ok(out.problems.some((p) => /no BRIVIO_API_KEY/.test(p)));
    // state untouched -> the same change is detected again next run
    assert.equal(JSON.parse(readFileSync(state, "utf8")).report.play.verdict, "LIVE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run: sends once, advances state, and stays quiet on the next identical run", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-ci-notify-"));
  try {
    const current = join(dir, "current.json");
    const state = join(dir, "state.json");
    writeFileSync(state, JSON.stringify({ report: LIVE_PLAY, notified: { "google-play": "LIVE" } }));
    writeFileSync(current, JSON.stringify(report()));
    const sent = [];
    const fakeFetch = async (url, init) => {
      sent.push(JSON.parse(init.body).subject);
      return { ok: true, status: 202 };
    };
    const env = { CURRENT: current, STATE: state, BRIVIO_API_KEY: "brivio_sk_test_x", ALERT_TO: "a@b.test", RUN_ID: "42" };

    const first = await run(env, fakeFetch, () => {});
    assert.equal(first.mailed, true);
    assert.equal(sent.length, 1);

    const second = await run(env, fakeFetch, () => {});
    assert.equal(second.kind, null); // state advanced -> no repeat
    assert.equal(sent.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run: rejects when the current report is missing", async () => {
  await assert.rejects(
    () => run({ CURRENT: join(tmpdir(), "definitely-missing-9b1f4.json") }, globalThis.fetch, () => {}),
    /cannot read CURRENT/,
  );
});

test("run: with no mail key it opens ONE issue and comments on it next time", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-ci-notify-"));
  try {
    const current = join(dir, "current.json");
    const state = join(dir, "state.json");
    // the alert repeats because no channel delivered it, so run must not advance the state
    writeFileSync(state, JSON.stringify({ report: LIVE_PLAY, notified: { "google-play": "LIVE" } }));
    writeFileSync(current, JSON.stringify(report()));
    const calls = [];
    const open = [];
    const fakeFetch = async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url.replace("https://api.github.com", "")}`);
      if (url.includes("/issues?state=open")) return { ok: true, status: 200, json: async () => open };
      if (init?.method === "POST" && url.endsWith("/issues")) {
        const body = JSON.parse(init.body);
        open.push({ number: 7, title: body.title });
        return { ok: true, status: 201, json: async () => ({ number: 7 }) };
      }
      return { ok: true, status: 201, json: async () => ({}) };
    };
    const env = {
      CURRENT: current,
      STATE: state,
      GITHUB_TOKEN: "ghs_test",
      GITHUB_REPOSITORY: "dragos-catalin/vmui",
      GITHUB_API_URL: "https://api.github.com",
      RUN_ID: "9",
    };

    const first = await run(env, fakeFetch, () => {});
    assert.equal(first.kind, "unlive");
    assert.equal(first.mailed, true);
    assert.equal(first.channel, "issue:created");
    assert.equal(open.length, 1);
    assert.match(open[0].title, /no longer LIVE/);

    // A delivered alert advances the state (that is the dedupe), so the next alert is a NEW
    // transition: the listing comes back LIVE. It must COMMENT on the existing issue.
    writeFileSync(current, JSON.stringify(LIVE_PLAY));
    const second = await run({ ...env, RUN_ID: "10" }, fakeFetch, () => {});
    assert.equal(second.kind, "live");
    assert.equal(second.channel, "issue:commented");
    assert.ok(calls.some((c) => /issues\/7\/comments/.test(c)), "second alert comments, never a new issue");
    assert.equal(open.length, 1, "exactly one issue exists");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run: a failed mail falls back to the issue channel and still counts as delivered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vatra-ci-notify-"));
  try {
    const current = join(dir, "current.json");
    const state = join(dir, "state.json");
    writeFileSync(state, JSON.stringify({ report: LIVE_PLAY, notified: { "google-play": "LIVE" } }));
    writeFileSync(current, JSON.stringify(report()));
    const fakeFetch = async (url, init) => {
      if (url.includes("api.brivio.ro")) return { ok: false, status: 500 };
      if (url.includes("/issues?state=open")) return { ok: true, status: 200, json: async () => [] };
      return { ok: true, status: 201, json: async () => ({ number: 3 }) };
    };
    const env = {
      CURRENT: current,
      STATE: state,
      BRIVIO_API_KEY: "brivio_sk_test_x",
      ALERT_TO: "a@b.test",
      GITHUB_TOKEN: "ghs_test",
      GITHUB_REPOSITORY: "dragos-catalin/vmui",
    };
    const out = await run(env, fakeFetch, () => {});
    assert.equal(out.mailed, true);
    assert.equal(out.channel, "issue:created");
    assert.ok(out.problems.some((p) => /brivio 500/.test(p)), "the mail failure is still reported");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
