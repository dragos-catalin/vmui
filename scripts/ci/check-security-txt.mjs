// Poartă pentru public/.well-known/security.txt (RFC 9116). Transformă cel mai tăcut mod de a
// rămâne fără contact de securitate — un `Expires` care trece neobservat — într-un eșec de CI.
//
//   node scripts/ci/check-security-txt.mjs            # iese 1 la orice constatare
//   node scripts/ci/check-security-txt.mjs --warn-days 120
//
// RFC 9116: `Contact` și `Expires` sunt obligatorii, iar `Expires` NU are voie să fie mai departe
// de un an în viitor (altfel valoarea nu mai e o promisiune). Semnalăm și apropierea expirării,
// pentru că un fișier expirat e mai rău decât unul absent: spune cercetătorilor că nu-l citim.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const MAX_FUTURE_DAYS = 365;

export function parseFields(text) {
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf(":");
    if (at === -1) continue;
    const name = line.slice(0, at).trim();
    fields[name] = fields[name] ?? [];
    fields[name].push(line.slice(at + 1).trim());
  }
  return fields;
}

/**
 * @param {string} text  the security.txt contents
 * @param {Date}   now   injectable, so the tests are not a calendar
 * @param {number} warnDays  start complaining this many days before Expires
 * @returns {{ok: boolean, findings: string[], expires: Date|null, daysLeft: number|null}}
 */
export function checkSecurityTxt(text, now = new Date(), warnDays = 60) {
  const findings = [];
  const fields = parseFields(text);

  const contact = fields.Contact ?? [];
  if (contact.length === 0) findings.push("Contact: missing (RFC 9116 requires it — otherwise nobody can reach you)");
  else if (!contact.some((c) => /^(mailto:|https:)/i.test(c))) {
    findings.push(`Contact: ${contact.join(", ")} — neither mailto: nor https: (RFC 9116 §2.5.4)`);
  }

  const raw = (fields.Expires ?? [])[0];
  let expires = null;
  let daysLeft = null;
  if (!raw) {
    findings.push("Expires: missing (RFC 9116 requires it; a file without one is invalid)");
  } else {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      findings.push(`Expires: '${raw}' is not a valid ISO 8601 date`);
    } else {
      expires = parsed;
      daysLeft = Math.floor((parsed.getTime() - now.getTime()) / 86_400_000);
      if (daysLeft < 0) findings.push(`Expires: ${raw} passed ${-daysLeft} day(s) ago — the file is invalid and reads as abandoned`);
      else if (daysLeft <= warnDays) findings.push(`Expires: ${raw} is ${daysLeft} day(s) away — renew it before it lapses`);
      if (daysLeft > MAX_FUTURE_DAYS) findings.push(`Expires: ${raw} is ${daysLeft} day(s) away, more than ${MAX_FUTURE_DAYS} (RFC 9116 §2.5.5 caps it at one year)`);
    }
  }

  return { ok: findings.length === 0, findings, expires, daysLeft };
}

const DEFAULT_PATH = "public/.well-known/security.txt";

export function main(argv) {
  const warnIdx = argv.indexOf("--warn-days");
  const warnDays = warnIdx === -1 ? 60 : Number(argv[warnIdx + 1]);
  const pathIdx = argv.indexOf("--file");
  const path = pathIdx === -1 ? DEFAULT_PATH : argv[pathIdx + 1];

  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    console.error(`✗ ${path} is missing — clients look for it at /.well-known/security.txt (RFC 9116)`);
    return 1;
  }

  const res = checkSecurityTxt(text, new Date(), warnDays);
  if (res.ok) {
    console.log(`✓ ${path}: Contact present, Expires ${res.expires.toISOString()} (${res.daysLeft} day(s) left, cap ${MAX_FUTURE_DAYS})`);
    return 0;
  }
  for (const f of res.findings) console.error(`✗ ${f}`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main(process.argv.slice(2)));
