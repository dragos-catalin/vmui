import "server-only";

/** Publisher identity, contacts and the public URL shown on /privacy, /legal, /licenses,
 *  /support and /account/delete. The emails and the source URL are real, published values; the
 *  only genuine gaps (postal address, phone, the not-yet-deployed product domain) are marked with
 *  PLACEHOLDER_VALUE and listed ONCE in docs/legal/LAWYER-CHECKLIST.md § "Owner actions".
 *  Env overrides let a fork publish its own. */
export const PLACEHOLDER_VALUE = "[owner action — see docs/legal/LAWYER-CHECKLIST.md § Owner actions]";
/** The host actually serving these legal pages today: the Vatra Cloud demo hub, which Google Play
 *  uses for the privacy/support/deletion URLs (submitted 2026-12-13). The dedicated product domain
 *  is not deployed yet — see PRODUCT_DOMAIN. */
export const DEFAULT_PUBLIC_URL = "https://vatra-demo-oouyuce4fq-lm.a.run.app";
/** Intended product domain; replaces DEFAULT_PUBLIC_URL once it is deployed (owner action). */
export const PRODUCT_DOMAIN = "https://vatra.dragoscatalin.ro";
/** Support mailbox actually published in the store listings (Google Play, Microsoft Store). */
export const DEFAULT_SUPPORT_EMAIL = "support@dragoscatalin.ro";
/** Shown as "Last updated" on /privacy and /support so stores see a dated policy. */
export const LEGAL_UPDATED = "2026-12-13";

export interface LegalConfig {
  publisher: string;
  country: string;
  /** Data-protection contact, published on /privacy, /legal and /account/delete. */
  privacyEmail: string;
  /** Security contact, published on /legal and /support (also security.txt). */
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
  /** True while the postal address (and phone) are still placeholders. */
  postalPlaceholder: boolean;
  /** Always false now: the support mailbox is a real, published value. */
  supportEmailPlaceholder: boolean;
  /** True while the public URL is not yet the final product domain (today: the demo hub). */
  publicUrlPlaceholder: boolean;
}

export function legalConfig(env: NodeJS.ProcessEnv = process.env): LegalConfig {
  const privacyEmail = env.VATRA_PRIVACY_EMAIL || "privacy@dragoscatalin.ro";
  const securityEmail = env.VATRA_SECURITY_EMAIL || "security@dragoscatalin.ro";
  const postal = env.VATRA_PUBLISHER_POSTAL || PLACEHOLDER_VALUE;
  const phone = env.VATRA_PUBLISHER_PHONE || PLACEHOLDER_VALUE;
  const publicUrl = (env.VATRA_PUBLIC_URL || DEFAULT_PUBLIC_URL).replace(/\/$/, "");
  const supportEmail = env.VATRA_SUPPORT_EMAIL || DEFAULT_SUPPORT_EMAIL;
  const postalPlaceholder = postal === PLACEHOLDER_VALUE;
  const supportEmailPlaceholder = false;
  // Interim while the URL is the demo hub, not the final product domain.
  const publicUrlPlaceholder = publicUrl !== PRODUCT_DOMAIN;
  return {
    publisher: env.VATRA_PUBLISHER_NAME || "Dragos Catalin Vladulescu",
    country: "Romania",
    privacyEmail,
    securityEmail,
    publicUrl,
    supportEmail,
    supportUrl: `${publicUrl}/support`,
    sourceUrl: env.VATRA_SOURCE_URL || "https://github.com/dragos-catalin/vmui",
    postal,
    phone,
    version: env.VATRA_VERSION || null,
    commit: env.VATRA_COMMIT ? env.VATRA_COMMIT.slice(0, 12) : null,
    placeholders: postalPlaceholder || publicUrlPlaceholder,
    postalPlaceholder,
    supportEmailPlaceholder,
    publicUrlPlaceholder,
  };
}
