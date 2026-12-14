#!/usr/bin/env node
// Unit tests for scripts/ops/appstore-shots.mjs — run with
//   node --test scripts/ops/appstore-shots.test.mjs
//
// NO network, NO gcloud: the HTTP layer is injected, so the tests drive the exact request
// sequence (POST body, one PUT per uploadOperation with its headers + byte slice, the final
// PATCH with the md5) against a scripted fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { run, SLOTS, BUNDLES, ApiError, orderFiles, recordSteps, discoverFiles } from "./appstore-shots.mjs";

const md5hex = (b) => createHash("md5").update(b).digest("hex");

// ------------------------------------------------------------------ fixtures

const BYTES = Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ"); // 26 bytes
const FILE = {
  slotId: "iphone-6.9",
  displayType: "APP_IPHONE_67",
  locale: "en-US",
  fileName: "iphone-6.9-en.png",
  bytes: BYTES,
};

const APP = {
  id: "APP1",
  type: "apps",
  attributes: { name: "Vatra", bundleId: "ro.vatra.home", primaryLocale: "en-US" },
};
const VER = {
  id: "VER1",
  type: "appStoreVersions",
  attributes: {
    versionString: "1.0",
    platform: "IOS",
    appStoreState: "PREPARE_FOR_SUBMISSION",
    createdDate: "2026-12-01T00:00:00Z",
  },
};
const LOC = { id: "LOC1", type: "appStoreVersionLocalizations", attributes: { locale: "en-US" } };
const SET = {
  id: "SET1",
  type: "appScreenshotSets",
  attributes: { screenshotDisplayType: "APP_IPHONE_67" },
};

// Two upload operations: the first 10 bytes and the rest.
const UPLOAD_OPS = [
  {
    method: "PUT",
    url: "https://upload.example/part1",
    length: 10,
    offset: 0,
    requestHeaders: [{ name: "Content-Type", value: "application/octet-stream" }],
  },
  {
    method: "PUT",
    url: "https://upload.example/part2",
    length: 16,
    offset: 10,
    requestHeaders: [{ name: "Content-Type", value: "application/octet-stream" }],
  },
];

// ------------------------------------------------------------------ fake fetch

const jsonRes = (status, obj) => ({ status, text: async () => JSON.stringify(obj) });
const textRes = (status, s) => ({ status, text: async () => s });

function makeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const req = {
      method: (opts.method || "GET").toUpperCase(),
      url,
      path: u.pathname,
      search: u.search,
      headers: opts.headers || {},
      body: opts.body,
    };
    calls.push(req);
    const res = handler(req, calls);
    if (!res) throw new Error(`unrouted ${req.method} ${url}`);
    return res;
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

/** A handler covering the whole flow; `opts` flips individual responses. */
function handler(opts = {}) {
  const {
    sets = [SET],
    existingShots = [],
    createSetStatus = 201,
    createSetBody = null,
    createShotStatus = 201,
    createShotBody = null,
    set = SET,
  } = opts;
  return (req) => {
    const full = req.path + (req.search || "");
    if (req.method === "GET" && full.startsWith("/v1/apps?")) return jsonRes(200, { data: [APP] });
    if (req.method === "GET" && req.path === "/v1/apps/APP1/appStoreVersions")
      return jsonRes(200, { data: [VER] });
    if (req.method === "GET" && req.path === "/v1/appStoreVersions/VER1/appStoreVersionLocalizations")
      return jsonRes(200, { data: [LOC] });
    if (req.method === "GET" && req.path === "/v1/appStoreVersionLocalizations/LOC1/appScreenshotSets")
      return jsonRes(200, { data: sets });
    if (req.method === "POST" && req.path === "/v1/appScreenshotSets")
      return textRes(createSetStatus, createSetBody ?? JSON.stringify({ data: set }));
    if (req.method === "GET" && /^\/v1\/appScreenshotSets\/[^/]+\/appScreenshots$/.test(req.path))
      return jsonRes(200, { data: existingShots });
    if (req.method === "POST" && req.path === "/v1/appScreenshots")
      return textRes(
        createShotStatus,
        createShotBody ?? JSON.stringify({ data: { id: "SHOT1", type: "appScreenshots", attributes: { uploadOperations: UPLOAD_OPS } } }),
      );
    if (req.method === "PUT" && req.url.startsWith("https://upload.example/")) return textRes(200, "");
    if (req.method === "DELETE" && /^\/v1\/appScreenshots\/[^/]+$/.test(req.path))
      return textRes(204, "");
    if (req.method === "PATCH" && /^\/v1\/appScreenshots\/[^/]+$/.test(req.path))
      return jsonRes(200, { data: { id: "SHOT1", type: "appScreenshots", attributes: { uploaded: true } } });
    return null;
  };
}

const creds = { token: "test.jwt" };
const collect = () => {
  const lines = [];
  return { lines, log: (l = "") => lines.push(l) };
};

// ------------------------------------------------------------------ happy path

test("upload: exact request sequence — POST body, one PUT per op, PATCH with md5", async () => {
  const fetchImpl = makeFetch(handler());
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });

  assert.equal(res.exit, 0);

  const mutating = fetchImpl.calls.filter((c) => c.method !== "GET");
  assert.deepEqual(
    mutating.map((c) => `${c.method} ${c.url.replace("https://api.appstoreconnect.apple.com", "")}`),
    [
      "POST /v1/appScreenshots",
      "PUT https://upload.example/part1",
      "PUT https://upload.example/part2",
      "PATCH /v1/appScreenshots/SHOT1",
    ],
  );

  // POST body: fileSize + fileName + the appScreenshotSet relationship.
  const post = fetchImpl.calls.find((c) => c.method === "POST" && c.path === "/v1/appScreenshots");
  assert.deepEqual(JSON.parse(post.body), {
    data: {
      type: "appScreenshots",
      attributes: { fileName: "iphone-6.9-en.png", fileSize: BYTES.length },
      relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: "SET1" } } },
    },
  });

  // One PUT per uploadOperation, to its own URL, with its headers and the right byte slice.
  const p1 = fetchImpl.calls.find((c) => c.url === "https://upload.example/part1");
  assert.equal(p1.method, "PUT");
  assert.equal(p1.headers["Content-Type"], "application/octet-stream");
  assert.equal(p1.headers["Content-Length"], "10");
  assert.deepEqual(Buffer.from(p1.body), BYTES.subarray(0, 10));

  const p2 = fetchImpl.calls.find((c) => c.url === "https://upload.example/part2");
  assert.equal(p2.headers["Content-Type"], "application/octet-stream");
  assert.equal(p2.headers["Content-Length"], "16");
  assert.deepEqual(Buffer.from(p2.body), BYTES.subarray(10, 26));

  // Final PATCH: uploaded:true + md5 of the whole file.
  const patch = fetchImpl.calls.find((c) => c.method === "PATCH");
  assert.deepEqual(JSON.parse(patch.body), {
    data: {
      type: "appScreenshots",
      id: "SHOT1",
      attributes: { uploaded: true, sourceFileChecksum: md5hex(BYTES) },
    },
  });

  assert.ok(lines.some((l) => l.includes("committed iphone-6.9-en.png")));
});

// ------------------------------------------------------------------ set creation

test("upload: creates the appScreenshotSet when none exists", async () => {
  const fetchImpl = makeFetch(
    handler({ sets: [], set: { id: "SET_NEW", type: "appScreenshotSets", attributes: { screenshotDisplayType: "APP_IPHONE_67" } } }),
  );
  const { log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });
  assert.equal(res.exit, 0);

  const createSet = fetchImpl.calls.find((c) => c.method === "POST" && c.path === "/v1/appScreenshotSets");
  assert.deepEqual(JSON.parse(createSet.body), {
    data: {
      type: "appScreenshotSets",
      attributes: { screenshotDisplayType: "APP_IPHONE_67" },
      relationships: {
        appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: "LOC1" } },
      },
    },
  });

  // The screenshot was then attached to the NEW set id.
  const post = fetchImpl.calls.find((c) => c.method === "POST" && c.path === "/v1/appScreenshots");
  assert.equal(JSON.parse(post.body).data.relationships.appScreenshotSet.data.id, "SET_NEW");
});

// ------------------------------------------------------------------ idempotency

test("upload: an existing same-name + same-size screenshot is skipped", async () => {
  const fetchImpl = makeFetch(
    handler({ existingShots: [{ id: "OLD", type: "appScreenshots", attributes: { fileName: FILE.fileName, fileSize: BYTES.length } }] }),
  );
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });
  assert.equal(res.exit, 0);

  assert.equal(fetchImpl.calls.filter((c) => c.method !== "GET").length, 0);
  assert.ok(lines.some((l) => l.includes("skip iphone-6.9-en.png")));
});

test("upload --replace: deletes the old screenshot first, then re-uploads", async () => {
  const fetchImpl = makeFetch(
    handler({ existingShots: [{ id: "OLD", type: "appScreenshots", attributes: { fileName: FILE.fileName, fileSize: BYTES.length } }] }),
  );
  const { log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true, replace: true });
  assert.equal(res.exit, 0);

  const del = fetchImpl.calls.find((c) => c.method === "DELETE");
  assert.equal(del.path, "/v1/appScreenshots/OLD");
  assert.ok(fetchImpl.calls.some((c) => c.method === "POST" && c.path === "/v1/appScreenshots"));
});

// ------------------------------------------------------------------ dry-run

test("dry-run (default): GETs run, every write is printed but nothing is sent", async () => {
  const fetchImpl = makeFetch(handler());
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: false });
  assert.equal(res.exit, 0);

  assert.equal(fetchImpl.calls.filter((c) => c.method !== "GET").length, 0);
  assert.ok(lines.some((l) => l.startsWith("DRY-RUN POST /v1/appScreenshots")));
  assert.ok(lines.some((l) => l.includes("sha256:"))); // body digest
});

// ------------------------------------------------------------------ list

test("list: prints the app, versions, locales and existing sets", async () => {
  const fetchImpl = makeFetch(
    handler({ existingShots: [{ id: "S1", type: "appScreenshots", attributes: { fileName: "iphone-6.9-en.png", fileSize: 26 } }] }),
  );
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [], log, mode: "list" });
  assert.equal(res.exit, 0);
  assert.equal(res.app.id, "APP1");
  assert.equal(res.versions[0].appStoreState, "PREPARE_FOR_SUBMISSION");
  assert.equal(res.versions[0].localizations[0].locale, "en-US");
  assert.equal(res.versions[0].localizations[0].sets[0].displayType, "APP_IPHONE_67");
  assert.equal(res.versions[0].localizations[0].sets[0].count, 1);
  assert.ok(lines.some((l) => l.includes("app Vatra (ro.vatra.home)")));
  assert.ok(lines.some((l) => l.includes("set APP_IPHONE_67 shots=1")));
  assert.equal(fetchImpl.calls.filter((c) => c.method !== "GET").length, 0);
});

// ------------------------------------------------------------------ failures

test("409 on the screenshot CREATE: exit 1 and the API body printed verbatim", async () => {
  const body = '{"errors":[{"status":"409","code":"ENTITY_ERROR.MEDIA_ASSET_CREATION_NOT_ALLOWED","detail":"already exists"}]}';
  const fetchImpl = makeFetch(handler({ createShotStatus: 409, createShotBody: body }));
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });
  assert.equal(res.exit, 1);
  assert.ok(lines.some((l) => l.includes("HTTP 409")));
  assert.ok(lines.some((l) => l.includes("ENTITY_ERROR.MEDIA_ASSET_CREATION_NOT_ALLOWED")));
});

test("409 on the SET CREATE: exit 1 and the API body printed verbatim", async () => {
  const body = '{"errors":[{"status":"409","code":"ENTITY_ERROR.RELATIONSHIP.INVALID","detail":"display type rejected; accepted: APP_IPHONE_67, APP_IPAD_PRO_3GEN_129"}]}';
  const fetchImpl = makeFetch(handler({ sets: [], createSetStatus: 409, createSetBody: body }));
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });
  assert.equal(res.exit, 1);
  assert.ok(lines.some((l) => l.includes("HTTP 409")));
  assert.ok(lines.some((l) => l.includes("accepted: APP_IPHONE_67, APP_IPAD_PRO_3GEN_129")));
});

test("http 500 on a byte upload: exit 1", async () => {
  const fetchImpl = makeFetch((req) => {
    if (req.method === "PUT" && req.url === "https://upload.example/part2") return textRes(500, "boom");
    return handler()(req);
  });
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });
  assert.equal(res.exit, 1);
  assert.ok(lines.some((l) => l.includes("HTTP 500")));
});

test("no app record: exit 1, the console steps are printed, and NOTHING is written", async () => {
  const calls = [];
  const fetchImpl = makeFetch((req) => {
    calls.push({ method: req.method, path: req.path });
    if (req.method === "GET" && req.path.startsWith("/v1/apps")) return jsonRes(200, { data: [] });
    return handler()(req);
  });
  const { lines, log } = collect();
  const res = await run({ fetchImpl, credentials: creds, files: [FILE], log, apply: true });
  assert.equal(res.exit, 1);
  assert.ok(lines.some((l) => l.includes("no App Store Connect app record")));
  // The operator is told exactly what to do, with THIS record's platform and SKU — the bare
  // "create it in the console first" is what made the next reader go hunting.
  const joined = lines.join("\n");
  assert.ok(lines.some((l) => l.includes("Apps -> the")), joined);
  assert.ok(lines.some((l) => l.includes("Platform: iOS")), joined);
  assert.ok(lines.some((l) => l.includes("Bundle ID: choose ro.vatra.home")), joined);
  assert.ok(lines.some((l) => l.includes("SKU: vatra-ios")), joined);
  assert.ok(lines.some((l) => l.includes("re-run this command")), joined);
  // `apply: true` was asked for, and still nothing was sent: no screenshot set, no upload, no PATCH.
  const writes = calls.filter((c) => c.method !== "GET");
  assert.equal(writes.length, 0, `a write was attempted: ${JSON.stringify(writes)}`);
  assert.equal(calls.filter((c) => c.path.includes("appScreenshots")).length, 0);
});

test("recordSteps names the record's own platform and SKU", () => {
  const mac = recordSteps("ro.vatra.desktop");
  assert.ok(mac.some((l) => l.includes("Platform: macOS")), mac.join("\n"));
  assert.ok(mac.some((l) => l.includes("SKU: vatra-macos")), mac.join("\n"));
  // An unknown bundle id still gets the steps, with a placeholder rather than a wrong SKU.
  const other = recordSteps("ro.example.other");
  assert.ok(other.some((l) => l.includes("<unique in the account>")), other.join("\n"));
  assert.ok(other.some((l) => l.includes("ro.example.other")), other.join("\n"));
});

// ------------------------------------------------------------------ mapping table

test("SLOTS: display types and canvases for this app", () => {
  assert.equal(SLOTS["iphone-6.9"].displayType, "APP_IPHONE_67");
  assert.deepEqual(SLOTS["iphone-6.9"].canvas, [1320, 2868]);
  assert.equal(SLOTS["ipad-13"].displayType, "APP_IPAD_PRO_3GEN_129");
  assert.deepEqual(SLOTS["ipad-13"].canvas, [2064, 2752]);
  assert.equal(SLOTS.watch.displayType, "APP_WATCH_SERIES_10");
  assert.deepEqual(SLOTS.watch.canvas, [416, 496]);
});

test("SLOTS + BUNDLES: the macOS leg is APP_DESKTOP at 1440x900 with `mac-` files", () => {
  assert.equal(SLOTS.macos.displayType, "APP_DESKTOP");
  assert.deepEqual(SLOTS.macos.canvas, [1440, 900]);
  assert.equal(SLOTS.macos.prefix, "mac");
  assert.deepEqual(BUNDLES["ro.vatra.home"].slots, ["iphone-6.9", "ipad-13", "watch"]);
  assert.deepEqual(BUNDLES["ro.vatra.desktop"].slots, ["macos"]);
  assert.deepEqual(BUNDLES["ro.vatra.desktop"].listings, ["apple-macos.en.json", "apple-macos.ro.json"]);
});

test("discoverFiles is bundle-aware (macos reads mac-<locale>.png, never iphone-*)", () => {
  const dir = mkdtempSync(join(tmpdir(), "asc-bundle-"));
  try {
    writeFileSync(join(dir, "mac-en.png"), Buffer.from("x"));
    writeFileSync(join(dir, "mac-ro.png"), Buffer.from("x"));
    const mac = discoverFiles(dir, "ro.vatra.desktop");
    assert.deepEqual(mac.files.map((f) => f.fileName), ["mac-en.png", "mac-ro.png"]);
    assert.ok(mac.files.every((f) => f.displayType === "APP_DESKTOP"));
    assert.deepEqual(mac.files.map((f) => f.locale), ["en-US", "ro"]);
    // The iOS record never looks for mac files, and finds none of its own here.
    const ios = discoverFiles(dir, "ro.vatra.home");
    assert.equal(ios.files.length, 0);
    assert.ok(ios.missing.every((m) => m.fileName !== "mac-en.png"));
    assert.ok(ios.missing.some((m) => m.fileName === "iphone-6.9-en.png"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ApiError carries the status and body", () => {
  const e = new ApiError(409, "the-body", "create");
  assert.equal(e.status, 409);
  assert.equal(e.body, "the-body");
  assert.ok(e instanceof Error);
});

test("orderFiles follows the manifest order and keeps unnamed files", () => {
  const manifest = {
    $order: ["appstore-watch", "appstore-iphone-69"],
    slots: {
      "appstore-iphone-69": { locales: { en: [{ file: "iphone-6.9-en.png" }], ro: [{ file: "iphone-6.9-ro.png" }] } },
      "appstore-watch": { locales: { en: [{ file: "watch-en.png" }], ro: [{ file: "watch-ro.png" }] } },
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "asc-order-"));
  try {
    const path = join(dir, "shots.json");
    writeFileSync(path, JSON.stringify(manifest));
    const files = [
      { fileName: "iphone-6.9-en.png" },
      { fileName: "iphone-6.9-ro.png" },
      { fileName: "watch-en.png" },
      { fileName: "watch-ro.png" },
      { fileName: "unlisted.png" },
    ];
    assert.deepEqual(
      orderFiles(files, path).map((f) => f.fileName),
      ["watch-en.png", "watch-ro.png", "iphone-6.9-en.png", "iphone-6.9-ro.png", "unlisted.png"],
    );
    // A missing manifest is not an error: discovery order stands, nothing is dropped.
    assert.deepEqual(
      orderFiles(files, join(dir, "does-not-exist.json")).map((f) => f.fileName),
      files.map((f) => f.fileName),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
