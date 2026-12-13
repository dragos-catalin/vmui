#!/usr/bin/env node
// Vatra store-status alert — the store-status sibling of codai's red-CI alert.
//
// Ported from E:\gh\codai\scripts\ci\ci-notify.mjs so this repo keeps ONE notification path
// (the family convention): the SAME delivery — Brivio POST https://api.brivio.ro/v1/email/send
// with an `emails:send` key — the SAME env names (BRIVIO_API_KEY, ALERT_TO) and the SAME
// fail-open rule (a transport/auth error never fails the workflow). What differs is the
// verdict: instead of CI red/green it diffs two runs of scripts/ops/watch-vatra-submissions.mjs
// and mails only when
//   * a store listing changed TO "LIVE", or
//   * a store listing changed FROM "LIVE" (a listing that went away), or
//   * a probe error REPEATS — a one-off transport blip stays quiet, and a persistent error is
//     mailed exactly ONCE per episode (never every run), because an `ERR_ALERTED` marker is
//     carried in the state file.
// The first run seeds the state and stays silent (nothing to compare against).
//
// usage:
//   CURRENT=<current.json> STATE=<state.json> node scripts/ci/ci-notify.mjs
//   DRY_RUN=1 ... node scripts/ci/ci-notify.mjs          # build the mail, send nothing
//
// env:
//   CURRENT         current watcher report JSON   (default .copilot-tmp/store-status/current.json)
//   STATE           state file {report,notified}  (default .copilot-tmp/store-status/state.json)
//   BRIVIO_API_KEY  brivio key with emails:send   (missing => no mail, logged, exit 0)
//   ALERT_TO        recipient (repo variable)     (missing => no mail, logged, exit 0)
//   GITHUB_TOKEN    fallback channel: the workflow's own token, used to open/comment an ISSUE
//   GITHUB_REPOSITORY  owner/repo for the issue fallback (both set by Actions)
//   GITHUB_API_URL  API base (default https://api.github.com; GH Enterprise sets it)
//   GH_ISSUE_LABEL  label that marks the one alert issue (default "store-status")
//   RUN_ID          workflow run id (idempotency key + dedupe across retries)
//   RUN_URL         link to the workflow run (optional)
//   DRY_RUN         "1" => print the mail, write nothing
//
// Two delivery channels, tried in order: brivio mail (needs BRIVIO_API_KEY + ALERT_TO), then a
// GitHub issue carrying the same subject/body. The issue channel exists so the alert needs NO
// secret from another GCP project: the workflow's own GITHUB_TOKEN is enough, and the owner sees
// the alert in the repository. A missing channel is logged and the alert is retried next run.
//
// exit: 0 = done (including a skipped mail on a transport/auth error)
//       2 = bad input (missing / unparseable CURRENT)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";

export const BRIVIO_URL = "https://api.brivio.ro/v1/email/send";
export const FROM = "Vatra <no-reply@mail.codai.ro>";
const TIMEOUT_MS = 10_000;

// ── state model ───────────────────────────────────────────────────────────────
// Every probe becomes a target:
//   LIVE / NOT_LIVE / ERROR    a store listing (Google Play, Apple per country)
//   UP   / DOWN    / ERROR     a legal URL (UP = a try answered 2xx, DOWN = answered non-2xx,
//                              ERROR = no HTTP answer at all)
// "LIVE" is the marker the owner waits for: a change to/from it is always mailed.

/** Flatten a watcher report into { key -> { label, url, state } } (stores first, then legal). */
export function targets(report) {
  const out = {};
  if (!report || typeof report !== "object") return out;
  const p = report.play;
  if (p) out["google-play"] = { label: `Google Play (${p.id})`, url: p.url, state: p.verdict };
  for (const a of report.apple ?? []) {
    out[`apple:${a.country}`] = {
      label: `Apple App Store (${a.country})`,
      url: a.url,
      state: a.verdict,
    };
  }
  for (const l of report.legal ?? []) {
    const up = l.reachable && (l.attempts ?? []).some((x) => x.ok);
    const state = !l.reachable ? "ERROR" : up ? "UP" : "DOWN";
    out[`legal:${l.name}`] = { label: `legal - ${l.name}`, url: l.url, state };
  }
  return out;
}

/**
 * Decide what (if anything) to mail. Pure — unit-tested.
 * prevReport may be null (first run). `notified` carries "ERR_ONCE" (a single error was seen,
 * stay quiet) / "ERR_ALERTED" (the persistent error was already mailed, stay quiet) markers.
 */
export function decide(current, prevReport, notified = {}) {
  const curr = targets(current);
  const prev = prevReport ? targets(prevReport) : null;
  const next = { ...notified };
  const changes = []; // { key, label, url, from, to }
  const live = []; // entering LIVE
  const unlived = []; // leaving LIVE
  const errors = []; // a probe error that repeated and was not already alerted

  for (const [key, c] of Object.entries(curr)) {
    const p = prev?.[key] ?? null;
    const n = notified[key];
    if (c.state !== "ERROR") {
      if (p && p.state !== c.state) {
        const ch = { key, label: c.label, url: c.url, from: p.state, to: c.state };
        changes.push(ch);
        if (c.state === "LIVE") live.push(ch);
        else if (p.state === "LIVE") unlived.push(ch);
      }
      next[key] = c.state; // a normal state: a future error counts as fresh again
    } else {
      const repeated = p?.state === "ERROR";
      if (!repeated) {
        next[key] = "ERR_ONCE"; // first sighting — stay quiet on a one-off blip
      } else if (n !== "ERR_ALERTED") {
        errors.push({ key, label: c.label, url: c.url });
        next[key] = "ERR_ALERTED"; // mailed once; further repeats stay quiet
      }
    }
  }

  let kind = null;
  if (live.length) kind = "live";
  else if (unlived.length) kind = "unlive";
  else if (errors.length) kind = "error";
  return { kind, changes, live, unlived, errors, notified: next, current: curr };
}

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Build the English mail (subject/text/html) with a short Romanian line at the end. */
export function buildEmail(d, runUrl = null) {
  const { kind, changes, live, unlived, errors } = d;
  const subject =
    kind === "live"
      ? `[Vatra] ${live[0].label} is LIVE${live.length > 1 ? ` (+${live.length - 1} more)` : ""}`
      : kind === "unlive"
        ? `[Vatra] ${unlived[0].label} is no longer LIVE`
        : kind === "error"
          ? `[Vatra] store probe error persists: ${errors.map((e) => e.key).join(", ")}`
          : "[Vatra] store status changed";

  const headline =
    kind === "live"
      ? "A Vatra store listing went LIVE."
      : kind === "unlive"
        ? "A Vatra store listing LEFT the live state."
        : kind === "error"
          ? "A Vatra store probe has been failing on two runs in a row."
          : "Vatra store status changed.";

  const lines = [headline, ""];
  if (changes.length) {
    lines.push("Changed:");
    for (const c of changes) lines.push(`- ${c.label}: ${c.from} -> ${c.to}  ${c.url}`);
    lines.push("");
  }
  if (errors.length) {
    lines.push("Repeating probe errors (mailed once per episode):");
    for (const e of errors) lines.push(`- ${e.label}: still ERROR  ${e.url}`);
    lines.push("");
  }
  if (runUrl) {
    lines.push(`Run: ${runUrl}`);
    lines.push("");
  }
  const ro =
    kind === "live"
      ? `RO: ${live.map((c) => c.label).join(", ")} ${live.length > 1 ? "sunt acum LIVE" : "este acum LIVE"}. Deschide: ${live[0].url}`
      : kind === "unlive"
        ? `RO: ${unlived.map((c) => c.label).join(", ")} nu mai ${unlived.length > 1 ? "sunt" : "este"} LIVE. Verifica: ${unlived[0].url}`
        : kind === "error"
          ? `RO: Verificarea a esuat din nou pentru ${errors.map((e) => e.label).join(", ")}. Verifica: ${errors[0].url}`
          : "RO: Starea magazinelor Vatra s-a schimbat.";
  lines.push(ro);

  const html = [
    `<p>${esc(headline)}</p>`,
    changes.length
      ? `<p><b>Changed</b></p><ul>${changes
          .map(
            (c) =>
              `<li><code>${esc(c.label)}</code>: ${esc(c.from)} &rarr; ${esc(c.to)} &mdash; <a href="${esc(c.url)}">${esc(c.url)}</a></li>`,
          )
          .join("")}</ul>`
      : "",
    errors.length
      ? `<p><b>Repeating probe errors</b></p><ul>${errors
          .map(
            (e) =>
              `<li><code>${esc(e.label)}</code>: still ERROR &mdash; <a href="${esc(e.url)}">${esc(e.url)}</a></li>`,
          )
          .join("")}</ul>`
      : "",
    runUrl ? `<p><a href="${esc(runUrl)}">Open the run</a></p>` : "",
    `<p><i>${esc(ro)}</i></p>`,
  ]
    .filter(Boolean)
    .join("");

  return { subject, text: lines.join("\n"), html, ro };
}

/** POST the mail to brivio. Throws on a non-2xx (caught by the caller — never fails the job). */
export async function sendMail(key, to, mail, idem, f = globalThis.fetch) {
  const r = await f(BRIVIO_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      accept: "application/json",
      "idempotency-key": idem,
    },
    body: JSON.stringify({
      from: FROM,
      to: [to],
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      category: "alert",
      tags: { kind: "store_status" },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`brivio ${r.status}`);
}

/**
 * Fallback channel: one issue per alert label, commented on (not duplicated) by later alerts.
 * Uses the workflow's own GITHUB_TOKEN, so no secret from another project is needed.
 * Throws on a non-2xx (caught by the caller — never fails the job).
 */
export async function sendIssue(token, repo, mail, label, opts = {}, f = globalThis.fetch) {
  const api = opts.api ?? "https://api.github.com";
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "content-type": "application/json",
    "x-github-api-version": "2022-11-28",
  };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const list = await f(
    `${api}/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=1`,
    { headers, signal },
  );
  if (!list.ok) throw new Error(`github list ${list.status}`);
  const open = await list.json();
  const body = `${mail.text}\n${mail.ro}\n`;
  if (Array.isArray(open) && open.length && open[0]?.number) {
    const c = await f(`${api}/repos/${repo}/issues/${open[0].number}/comments`, {
      method: "POST",
      headers,
      body: JSON.stringify({ body }),
      signal,
    });
    if (!c.ok) throw new Error(`github comment ${c.status}`);
    return { action: "commented", number: open[0].number };
  }
  const created = await f(`${api}/repos/${repo}/issues`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: mail.subject, body, labels: [label] }),
    signal,
  });
  if (!created.ok) throw new Error(`github create ${created.status}`);
  const issue = await created.json();
  return { action: "created", number: issue.number };
}

export async function run(env = process.env, f = globalThis.fetch, log = console.log) {
  const currentPath = env.CURRENT || ".copilot-tmp/store-status/current.json";
  const statePath = env.STATE || ".copilot-tmp/store-status/state.json";
  const dry = env.DRY_RUN === "1";

  let current;
  try {
    current = JSON.parse(readFileSync(currentPath, "utf8"));
  } catch (e) {
    throw new Error(`cannot read CURRENT ${currentPath}: ${e.message ?? e}`);
  }

  let state = { report: null, notified: {} };
  try {
    state = { ...state, ...JSON.parse(readFileSync(statePath, "utf8")) };
  } catch {
    /* first run — no previous state */
  }

  const d = decide(current, state.report, state.notified ?? {});
  const out = {
    kind: d.kind,
    changes: d.changes.map((c) => `${c.key}:${c.from}->${c.to}`),
    errors: d.errors.map((e) => e.key),
    mailed: false,
    channel: null,
    problems: [],
  };

  const wantedMail = Boolean(d.kind);
  if (wantedMail) {
    const mail = buildEmail(d, env.RUN_URL || null);
    let mailFailed = false;
    if (dry) log(`dry-run mail: ${mail.subject}`);
    else if (env.BRIVIO_API_KEY && env.ALERT_TO) {
      const idem = `vatra-store-${env.RUN_ID ?? Date.now()}-${d.kind}`;
      try {
        await sendMail(env.BRIVIO_API_KEY, env.ALERT_TO, mail, idem, f);
        out.mailed = true;
        out.channel = "mail";
      } catch (e) {
        out.problems.push(String(e.message ?? e));
        mailFailed = true;
      }
    }
    // Fall back to a GitHub issue: it needs no secret from another project, only the workflow token.
    const issueWanted = !dry && !out.mailed && (mailFailed || !(env.BRIVIO_API_KEY && env.ALERT_TO));
    if (issueWanted && env.GITHUB_TOKEN && env.GITHUB_REPOSITORY) {
      try {
        const r = await sendIssue(
          env.GITHUB_TOKEN,
          env.GITHUB_REPOSITORY,
          mail,
          env.GH_ISSUE_LABEL || "store-status",
          { api: env.GITHUB_API_URL },
          f,
        );
        out.mailed = true; // delivered, by the other channel
        out.channel = `issue:${r.action}`;
      } catch (e) {
        out.problems.push(`issue: ${String(e.message ?? e)}`);
      }
    }
    if (!out.mailed && !dry && out.problems.length === 0) {
      out.problems.push("no BRIVIO_API_KEY / ALERT_TO and no GITHUB_TOKEN / GITHUB_REPOSITORY: alert not sent");
    }
  }

  // Advance the state (report + notified markers) so the next run diffs against THIS one.
  // Only when no mail was needed, or the mail actually went out: a wanted-but-unsent alert
  // (no key / transport error) must be RETRIED next run, not silently consumed.
  const advance = !dry && (!wantedMail || out.mailed);
  if (advance) {
    try {
      mkdirSync(dirname(statePath), { recursive: true });
      writeFileSync(statePath, JSON.stringify({ report: current, notified: d.notified }, null, 2) + "\n");
    } catch (e) {
      out.problems.push(`state write: ${e.message ?? e}`);
    }
  } else if (wantedMail && !dry) {
    out.problems.push("alert wanted but not sent: state NOT advanced (will retry next run)");
  }

  log(JSON.stringify(out));
  for (const e of out.problems) log(`::warning::ci-notify: ${e}`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().then(
    () => process.exit(0),
    (e) => {
      console.error(`ci-notify: ${e.message ?? e}`);
      process.exit(2);
    },
  );
}
