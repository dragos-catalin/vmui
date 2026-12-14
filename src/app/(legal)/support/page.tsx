import { LegalList, LegalText, MailLink, Placeholder } from "@/components/legal/legal-bits";
import { PageHeader, PageSection, PageShell } from "@/components/ui";
import { LEGAL_UPDATED, legalConfig } from "@/lib/legal/config";
import { LifeBuoy } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("legal.support");
  return { title: t("metaTitle") };
}

/** Public support page (store Support URL + in-app help link). No shell, no account needed. */
export default async function SupportPage() {
  const t = await getTranslations("legal.support");
  const tl = await getTranslations("legal");
  const c = legalConfig();
  const link = "font-medium text-primary-text underline underline-offset-4";
  return (
    <PageShell width="narrow">
      <PageHeader title={t("title")} description={t("description")} icon={<LifeBuoy />} />
      <p className="text-xs text-fg-muted">{tl("updated", { date: LEGAL_UPDATED })}</p>
      <PageSection title={t("contact.title")}>
        <LegalText>{t("contact.body")}</LegalText>
        <p className="mt-2 text-sm">
          <MailLink email={c.supportEmail} />
        </p>
        <p className="mt-1 text-xs text-fg-muted">{t("contact.languages")}</p>
      </PageSection>
      <PageSection title={t("site.title")}>
        <LegalText>{t("site.body")}</LegalText>
        <p className="mt-2 break-all font-mono text-xs text-fg-muted">
          {c.supportUrl}
          <Placeholder show={c.publicUrlPlaceholder} label={tl("todoOwner")} />
        </p>
      </PageSection>
      <PageSection title={t("help.title")}>
        <LegalList items={t.raw("help.items") as string[]} />
      </PageSection>
      <PageSection title={t("docs.title")} description={t("docs.body")}>
        <ul className="space-y-2 text-sm">
          <li>
            <a href={`${c.sourceUrl}/blob/main/docs/INSTALL.md`} rel="noreferrer" className={link}>
              {t("docs.install")}
            </a>
          </li>
          <li>
            <a href={c.sourceUrl} rel="noreferrer" className={link}>
              {t("docs.readme")}
            </a>
          </li>
          <li>
            <a href={`${c.sourceUrl}/blob/main/deploy/vatra/haos-addon/vatra/DOCS.md`} rel="noreferrer" className={link}>
              {t("docs.assistant")}
            </a>
          </li>
        </ul>
      </PageSection>
      <PageSection title={t("security.title")}>
        <LegalText>{t("security.body", { email: c.securityEmail })}</LegalText>
        <p className="mt-2 text-sm">
          <MailLink email={c.securityEmail} />
        </p>
      </PageSection>
      <PageSection title={t("status.title")}>
        <LegalText>{t("status.body")}</LegalText>
      </PageSection>
      <PageSection title={t("legal.title")}>
        <ul className="space-y-2 text-sm">
          <li>
            <Link href="/privacy" className={link}>
              {t("legal.privacy")}
            </Link>
          </li>
          <li>
            <Link href="/legal" className={link}>
              {t("legal.contact")}
            </Link>
          </li>
          <li>
            <Link href="/terms" className={link}>
              {t("legal.terms")}
            </Link>
          </li>
          <li>
            <Link href="/account/delete" className={link}>
              {t("legal.delete")}
            </Link>
          </li>
        </ul>
      </PageSection>
    </PageShell>
  );
}
