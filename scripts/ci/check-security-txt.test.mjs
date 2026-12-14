import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkSecurityTxt, parseFields } from "./check-security-txt.mjs";

// A5 din docs/legal/LAWYER-CHECKLIST.md era „memento de calendar pentru owner". Un memento pe care
// nimeni nu-l vede e felul cel mai tăcut de a pierde contactul de securitate, deci devine o poartă.
// Testele fixează „acum", deci nu depind de calendarul pe care rulează.

const NOW = new Date("2026-12-14T00:00:00.000Z");
const good = (expires) => `Contact: mailto:security@example.com\nExpires: ${expires}\n`;

test("parseFields ignores comments and blank lines and keeps repeated keys", () => {
  const f = parseFields("# comment\n\nContact: mailto:a@b.c\nContact: https://example.com/security\nPolicy: https://x\n");
  assert.deepEqual(f.Contact, ["mailto:a@b.c", "https://example.com/security"]);
  assert.deepEqual(f.Policy, ["https://x"]);
});

test("a healthy file passes and reports the days left", () => {
  const r = checkSecurityTxt(good("2027-06-01T00:00:00.000Z"), NOW);
  assert.equal(r.ok, true);
  assert.equal(r.findings.length, 0);
  assert.equal(r.daysLeft, 169);
});

test("an expired Expires is a finding, not a pass", () => {
  const r = checkSecurityTxt(good("2026-12-13T00:00:00.000Z"), NOW);
  assert.equal(r.ok, false);
  assert.match(r.findings.join("\n"), /passed 1 day\(s\) ago/);
});

test("approaching expiry is a finding before it lapses", () => {
  const r = checkSecurityTxt(good("2027-01-10T00:00:00.000Z"), NOW);
  assert.equal(r.ok, false);
  assert.match(r.findings.join("\n"), /27 day\(s\) away/);
});

test("the warn window is respected: 30 days is silent with --warn-days 7", () => {
  const r = checkSecurityTxt(good("2027-01-10T00:00:00.000Z"), NOW, 7);
  assert.equal(r.ok, true, "27 days left is fine when the window is 7");
});

test("an Expires beyond one year is a finding (RFC 9116 §2.5.5)", () => {
  const r = checkSecurityTxt(good("2028-06-01T00:00:00.000Z"), NOW);
  assert.equal(r.ok, false);
  assert.match(r.findings.join("\n"), /more than 365/);
});

test("missing Contact or a non-URI Contact is a finding", () => {
  assert.match(checkSecurityTxt("Expires: 2027-06-01T00:00:00.000Z\n", NOW).findings.join("\n"), /Contact: missing/);
  assert.match(checkSecurityTxt("Contact: security@example.com\nExpires: 2027-06-01T00:00:00.000Z\n", NOW).findings.join("\n"), /neither mailto: nor https:/);
});

test("a missing or unparseable Expires is a finding", () => {
  assert.match(checkSecurityTxt("Contact: mailto:a@b.c\n", NOW).findings.join("\n"), /Expires: missing/);
  assert.match(checkSecurityTxt("Contact: mailto:a@b.c\nExpires: soon\n", NOW).findings.join("\n"), /not a valid ISO 8601 date/);
});

test("integration: the file this repo actually ships is valid today", () => {
  const text = readFileSync("public/.well-known/security.txt", "utf8");
  const r = checkSecurityTxt(text, new Date("2026-12-14T00:00:00.000Z"));
  assert.equal(r.ok, true, `expected the shipped security.txt to be valid, got: ${r.findings.join("; ")}`);
  assert.equal(r.daysLeft, 328);
});
