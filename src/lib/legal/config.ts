import "server-only";

/** Publisher identity, contacts and the public URL shown on /privacy, /legal, /licenses,
 *  /support and /account/delete. Values marked PLACEHOLDER must be confirmed by the owner
 *  before store launch (docs/legal/LAWYER-CHECKLIST.md, "Placeholders"); every page shows a
 *  visible TODO(owner) marker while a value is still the default. Env overrides let a fork
 *  publish its own. */
export const PLACEHOLDER_POSTAL = "[P.O. box — owner to fill before store launch]";
/** Interim product domain until the owner buys the dedicated one (docs/product/PLAN.md, decisions 2026-11-07). */
export const DEFAULT_PUBLIC_URL = "https://vatra.dragoscatalin.ro";
/** Interim support mailbox until the owner confirms a dedicated one. */
export const DEFAULT_SUPPORT_EMAIL = "support@dragoscatalin.ro";
/** Shown as "Last updated" on /privacy and /support so stores see a dated policy. */
export const LEGAL_UPDATED = "2026-12-13";

export interface LegalConfig {
  publisher: string;
  country: string;
  /** PLACEHOLDER until the owner confirms the mailbox. */
  privacyEmail: string;
  /** PLACEHOLDER until the owner confirms the mailbox. */
  securityEmail: string;
  /** Public base URL the store listings must point at (no trailing slash). */
  publicUrl: string;
  /** Public support mailbox shown on /support and in store listings. */
  supportEmail: string;
  /** `${publicUrl}/support` — the Support URL for store submissions. */
  supportUrl: string;
  /** GitHub source repository (licences page and doc links). */
  sourceUrl: string;
  postal: string;
  phone: string;
  version: string | null;
  commit: string | null;
  /** True while any contact value is still the default placeholder. */
  placeholders: boolean;
  /** True while the postal address is still the placeholder. */
  postalPlaceholder: boolean;
  /** True while the support mailbox is still the interim default. */
  supportEmailPlaceholder: boolean;
  /** True while the public URL is still the interim product domain. */
  publicUrlPlaceholder: boolean;
}

export function legalConfig(env: NodeJS.ProcessEnv = process.env): LegalConfig {
  const privacyEmail = env.VATRA_PRIVACY_EMAIL || "privacy@dragoscatalin.ro";
  const securityEmail = env.VATRA_SECURITY_EMAIL || "security@dragoscatalin.ro";
  const postal = env.VATRA_PUBLISHER_POSTAL || PLACEHOLDER_POSTAL;
  const phone = env.VATRA_PUBLISHER_PHONE || PLACEHOLDER_POSTAL;
  const publicUrl = (env.VATRA_PUBLIC_URL || DEFAULT_PUBLIC_URL).replace(/\/$/, "");
  const supportEmail = env.VATRA_SUPPORT_EMAIL || DEFAULT_SUPPORT_EMAIL;
  const postalPlaceholder = postal === PLACEHOLDER_POSTAL;
  const supportEmailPlaceholder = !env.VATRA_SUPPORT_EMAIL;
  const publicUrlPlaceholder = !env.VATRA_PUBLIC_URL;
  return {
    publisher: env.VATRA_PUBLISHER_NAME || "Dragos Catalin Vladulescu",
    country: "Romania",
    privacyEmail,
    securityEmail,
    publicUrl,
    supportEmail,
    supportUrl: `${publicUrl}/support`,
    sourceUrl: env.VATRA_SOURCE_URL || "https://github.com/dragoscatalin/vatra",
    postal,
    phone,
    version: env.VATRA_VERSION || null,
    commit: env.VATRA_COMMIT ? env.VATRA_COMMIT.slice(0, 12) : null,
    placeholders: !env.VATRA_PRIVACY_EMAIL || !env.VATRA_SECURITY_EMAIL || postalPlaceholder || supportEmailPlaceholder || publicUrlPlaceholder,
    postalPlaceholder,
    supportEmailPlaceholder,
    publicUrlPlaceholder,
  };
}
