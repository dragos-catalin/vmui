#!/usr/bin/env node
// Build and validate the Microsoft Store (Partner Center) submission payload for the Vatra
// desktop app, from the repo's own sources:
//
//   • apps/desktop/store/partner-center.json      — product identity, package, properties, IARC, notes
//   • store/listing/microsoft-store.en.json        — listing copy (en-us)
//   • store/listing/microsoft-store.ro.json        — listing copy (ro-ro)
//
// It prints the field -> value mapping ready to paste into Partner Center, and it FAILS LOUDLY
// (exit 1) if a field Partner Center requires is missing, empty or malformed, so a submission is
// never attempted with a hole in it. Dependency-free (Node ESM, node: builtins only).
//
// usage:
//   node scripts/ops/partner-center-payload.mjs            # human report + validation
//   node scripts/ops/partner-center-payload.mjs --json     # the payload as JSON (validation errors still go to stderr, exit 1)
//   node scripts/ops/partner-center-payload.mjs --help
//
// exit: 0 = payload complete and valid · 1 = a required field is missing/invalid · 2 = bad usage
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

// File-path overrides exist only so the validator can be tested against mutated copies; production
// uses the repo paths below.
const PARTNER_CENTER = process.env.VATRA_PC_FILE ?? path.join(repoRoot, "apps", "desktop", "store", "partner-center.json");
const LISTING_EN = process.env.VATRA_LISTING_EN_FILE ?? path.join(repoRoot, "store", "listing", "microsoft-store.en.json");
const LISTING_RO = process.env.VATRA_LISTING_RO_FILE ?? path.join(repoRoot, "store", "listing", "microsoft-store.ro.json");

// Same copy limits the store gate enforces (store/scripts/check-limits.mjs).
const LIMITS = { shortDescription: 200, description: 10000, keywords: 7, keyword: 30, whatNew: 1500, notes: 2000 };

const HELP = `partner-center-payload — build + validate the Vatra Microsoft Store submission payload

usage:
  node scripts/ops/partner-center-payload.mjs [--json] [--help]

options:
  --json        emit the assembled payload as JSON (errors still print to stderr)
  --help, -h    this text

Reads apps/desktop/store/partner-center.json + store/listing/microsoft-store.{en,ro}.json.
Exit 0 = valid · 1 = a required field is missing/invalid · 2 = bad usage.
Field -> value mapping and the Learn sources: docs/runbooks/microsoft-store-submission.md.`;

function parseArgs(argv) {
  const o = { json: false, help: false };
  for (const a of argv) {
    if (a === "--json") o.json = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else {
      process.stderr.write(`unknown argument: ${a}\n\n${HELP}\n`);
      process.exit(2);
    }
  }
  return o;
}

function readJson(file, label) {
  if (!fs.existsSync(file)) {
    process.stderr.write(`FATAL: ${label} not found at ${file}\n`);
    process.exit(1);
  }
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    process.stderr.write(`FATAL: ${label} is not valid JSON (${e.message})\n`);
    process.exit(1);
  }
}

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;
const isHttpUrl = (v) => typeof v === "string" && /^https:\/\/[^\s]+$/i.test(v);
const isEmail = (v) => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

function buildPayload(pc, en, ro) {
  return {
    meta: {
      generatedBy: "scripts/ops/partner-center-payload.mjs",
      surface: "desktop",
      source: {
        productFacts: "apps/desktop/store/partner-center.json",
        listingCopy: ["store/listing/microsoft-store.en.json", "store/listing/microsoft-store.ro.json"],
      },
    },
    product: {
      reservedName: pc.product?.reservedName,
      appType: pc.product?.type,
      publisherDisplayName: pc.product?.publisherDisplayName,
      category: pc.product?.category,
      subcategory: pc.product?.subcategory ?? null,
      secondaryCategory: pc.product?.secondaryCategory ?? null,
      pricing: pc.product?.pricing,
      markets: pc.product?.markets,
      urls: pc.product?.urls,
      ageRating: pc.product?.ageRating,
    },
    package: pc.package,
    properties: pc.properties,
    ageRatingQuestionnaire: pc.iarc,
    listings: {
      "en-us": {
        title: en.productName,
        shortDescription: en.shortDescription,
        description: en.description,
        keywords: en.keywords,
        features: en.features,
        whatNew: en.whatNew,
        urls: en.urls,
        systemRequirements: en.systemRequirements,
      },
      "ro-ro": {
        title: ro.productName,
        shortDescription: ro.shortDescription,
        description: ro.description,
        keywords: ro.keywords,
        features: ro.features,
        whatNew: ro.whatNew,
        urls: ro.urls,
        systemRequirements: ro.systemRequirements,
      },
    },
    notesForCertification: pc.certificationNotes,
  };
}

function validate(payload) {
  const errors = [];
  const warnings = [];
  const need = (cond, msg) => { if (!cond) errors.push(msg); };

  const p = payload.product;
  need(isNonEmptyString(p.reservedName), "product.reservedName is empty (reserve the name in Partner Center)");
  need(p.appType === "EXE" || p.appType === "MSI", `product.type must be EXE or MSI (got ${JSON.stringify(p.appType)})`);
  need(isNonEmptyString(p.publisherDisplayName), "product.publisherDisplayName is empty");
  need(isNonEmptyString(p.category), "product.category is empty (required by Partner Center)");
  need(isNonEmptyString(p.pricing), "product.pricing is empty");
  need(!!p.markets, "product.markets is empty");
  need(isNonEmptyString(p.ageRating), "product.ageRating is empty");

  const u = p.urls ?? {};
  need(isHttpUrl(u.privacyPolicyUrl), "product.urls.privacyPolicyUrl must be an https URL");
  need(isHttpUrl(u.supportUrl), "product.urls.supportUrl must be an https URL");
  need(isHttpUrl(u.website), "product.urls.website must be an https URL");
  need(isEmail(u.supportEmail), "product.urls.supportEmail must be a valid e-mail");

  const pkg = payload.package ?? {};
  need(isHttpUrl(pkg.installerUrl), "package.installerUrl must be an https URL");
  if (isNonEmptyString(pkg.installerUrl) && pkg.installerUrl.includes("${version}")) {
    warnings.push("package.installerUrl still contains the ${version} template — substitute the real versioned URL before submitting");
  }
  if (isNonEmptyString(pkg.installerUrl) && !/\.exe($|\?)/i.test(pkg.installerUrl)) {
    warnings.push("package.installerUrl does not end in .exe — an EXE submission must point at a standalone .exe installer");
  }
  need(pkg.appType === "Win32" || pkg.appType === "EXE" || pkg.appType === "MSI", "package.appType must describe a Win32 EXE/MSI app");
  need(Array.isArray(pkg.architecture) && pkg.architecture.length > 0, "package.architecture must list at least one architecture");
  need(isNonEmptyString(pkg.silentInstallArgs), "package.silentInstallArgs is empty (Partner Center runs the installer silently)");
  need(Array.isArray(pkg.installerLanguages) && pkg.installerLanguages.length > 0, "package.installerLanguages must list at least one language");

  const sr = payload.properties?.systemRequirements ?? {};
  need(isNonEmptyString(sr.os), "properties.systemRequirements.os is empty");
  need(isNonEmptyString(sr.minOsVersion), "properties.systemRequirements.minOsVersion is empty (e.g. 10.0.17763.0)");
  need(Array.isArray(sr.architectures) && sr.architectures.length > 0, "properties.systemRequirements.architectures must list at least one architecture");

  const iarc = payload.ageRatingQuestionnaire;
  need(iarc && typeof iarc === "object" && Object.keys(iarc).length > 0, "iarc questionnaire answers are missing");

  need(isNonEmptyString(payload.notesForCertification), "certificationNotes is empty (notes for certification; a hub-requiring app needs them)");
  if (isNonEmptyString(payload.notesForCertification) && payload.notesForCertification.length > LIMITS.notes) {
    errors.push(`certificationNotes is ${payload.notesForCertification.length} chars (max ${LIMITS.notes})`);
  }

  for (const locale of ["en-us", "ro-ro"]) {
    const l = payload.listings[locale];
    need(isNonEmptyString(l.title), `listings.${locale}.title is empty`);
    need(isNonEmptyString(l.shortDescription), `listings.${locale}.shortDescription is empty`);
    need(isNonEmptyString(l.description), `listings.${locale}.description is empty`);
    for (const f of ["shortDescription", "description", "whatNew"]) {
      const v = l[f];
      if (isNonEmptyString(v) && v.length > LIMITS[f]) {
        errors.push(`listings.${locale}.${f} is ${v.length} chars (max ${LIMITS[f]})`);
      }
    }
    if (Array.isArray(l.keywords)) {
      if (l.keywords.length > LIMITS.keywords) errors.push(`listings.${locale}.keywords has ${l.keywords.length} items (max ${LIMITS.keywords})`);
      for (const k of l.keywords) {
        if (typeof k === "string" && k.length > LIMITS.keyword) errors.push(`listings.${locale}.keywords item "${k}" is ${k.length} chars (max ${LIMITS.keyword})`);
      }
    }
    const lu = l.urls ?? {};
    if (lu.privacyPolicyUrl && u.privacyPolicyUrl && lu.privacyPolicyUrl !== u.privacyPolicyUrl) {
      warnings.push(`listings.${locale}.urls.privacyPolicyUrl differs from product.urls.privacyPolicyUrl`);
    }
  }

  if (payload.listings["en-us"].title !== p.reservedName) {
    warnings.push(`listing title "${payload.listings["en-us"].title}" differs from product.reservedName "${p.reservedName}"`);
  }
  return { errors, warnings };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { process.stdout.write(HELP + "\n"); return; }

  const pc = readJson(PARTNER_CENTER, "partner-center.json");
  const en = readJson(LISTING_EN, "microsoft-store.en.json");
  const ro = readJson(LISTING_RO, "microsoft-store.ro.json");

  const payload = buildPayload(pc, en, ro);
  const { errors, warnings } = validate(payload);

  if (args.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    const lines = [];
    const p = payload.product;
    lines.push("Microsoft Store submission payload — Vatra (desktop, EXE)");
    lines.push("=============================================================");
    lines.push("");
    lines.push("Product identity");
    lines.push(`  Reserved name            : ${p.reservedName}`);
    lines.push(`  Publisher display name   : ${p.publisherDisplayName}`);
    lines.push(`  Category / subcategory   : ${p.category} / ${p.subcategory ?? "-"} (secondary: ${p.secondaryCategory ?? "-"})`);
    lines.push(`  Pricing / markets        : ${p.pricing} / ${p.markets?.mode} — ${p.markets?.note ?? ""}`);
    lines.push(`  Age rating               : ${p.ageRating}`);
    lines.push(`  Privacy policy URL       : ${p.urls?.privacyPolicyUrl}`);
    lines.push(`  Support URL / e-mail     : ${p.urls?.supportUrl} / ${p.urls?.supportEmail}`);
    lines.push(`  Website                  : ${p.urls?.website}`);
    lines.push("");
    lines.push("Package");
    lines.push(`  Type / architecture     : ${payload.package?.appType} / ${(payload.package?.architecture ?? []).join(", ")}`);
    lines.push(`  Installer URL           : ${payload.package?.installerUrl}`);
    lines.push(`  Silent args / scope     : ${payload.package?.silentInstallArgs} / ${payload.package?.installScope}`);
    lines.push(`  Languages               : ${(payload.package?.installerLanguages ?? []).join(", ")}`);
    lines.push("");
    lines.push("System requirements");
    lines.push(`  OS (min build)          : ${payload.properties?.systemRequirements?.os} (${payload.properties?.systemRequirements?.minOsVersion})`);
    lines.push(`  Architectures           : ${(payload.properties?.systemRequirements?.architectures ?? []).join(", ")}`);
    lines.push(`  HW required / recommended: ${(payload.properties?.systemRequirements?.hardwareRequired ?? []).join(", ") || "none"} / ${(payload.properties?.systemRequirements?.hardwareRecommended ?? []).join(", ")}`);
    lines.push("");
    lines.push("Listings (copy from store/listing/*.json)");
    for (const locale of ["en-us", "ro-ro"]) {
      const l = payload.listings[locale];
      lines.push(`  ${locale.padEnd(6)}: "${l.shortDescription}" (${l.shortDescription?.length ?? 0}/${LIMITS.shortDescription} chars, ${l.description?.length ?? 0}/${LIMITS.description} desc)`);
    }
    lines.push("");
    lines.push("Age rating (IARC questionnaire)");
    for (const [k, v] of Object.entries(payload.ageRatingQuestionnaire ?? {})) {
      lines.push(`  ${k.padEnd(26)}: ${typeof v === "string" ? v : String(v)}`);
    }
    lines.push("");
    lines.push("Notes for certification");
    lines.push(`  ${payload.notesForCertification}`);
    process.stdout.write(lines.join("\n") + "\n");
  }

  // In --json mode stdout stays pure JSON; everything else goes to stderr. In human mode the
  // report, warnings and result share stdout so the order is stable.
  const out = args.json ? process.stderr : process.stdout;
  const report = [];
  for (const w of warnings) report.push(`WARN  ${w}`);
  for (const e of errors) report.push(`ERROR ${e}`);
  if (report.length) out.write("\n" + report.join("\n") + "\n");

  if (errors.length) {
    out.write(`\nRESULT: FAIL (${errors.length} required field problem${errors.length === 1 ? "" : "s"}) — not ready to submit\n`);
    process.exit(1);
  }
  out.write(`\nRESULT: PASS — payload complete${warnings.length ? ` (${warnings.length} warning${warnings.length === 1 ? "" : "s"} above)` : ""}\n`);
}

main();
