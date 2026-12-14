import { LegalList, LegalText, MailLink } from "@/components/legal/legal-bits";
import { PageHeader, PageSection, PageShell } from "@/components/ui";
import { LEGAL_UPDATED, legalConfig } from "@/lib/legal/config";
import { ScrollText } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("legal.terms");
  return { title: t("metaTitle") };
}

/** Public terms of use (store Terms-of-Service URL). States only what is actually in force today:
 *  the AGPL-3.0 licence of the hub software and the acceptable-use rules. The Vatra Cloud beta
 *  terms are included but marked as drafts pending lawyer review — docs/legal/TERMS-CLOUD-DRAFT.md
 *  is NOT in force; nothing here is a contract the publisher has not committed to. */
export default async function TermsPage() {
  const t = await getTranslations("legal.terms");
  const tl = await getTranslations("legal");
  const c = legalConfig();
  return (
    <PageShell width="narrow">
      <PageHeader title={t("title")} description={t("description")} icon={<ScrollText />} />
      <p className="text-xs text-fg-muted">{tl("updated", { date: LEGAL_UPDATED })}</p>
      <p role="note" className="rounded-[var(--radius-md)] border border-border bg-surface-2 px-3 py-2 text-sm text-fg-muted">
        {t("inForce")}
      </p>
      <PageSection title={t("scope.title")}>
        <LegalText>{t("scope.body")}</LegalText>
      </PageSection>
      <PageSection title={t("software.title")}>
        <LegalText>{t("software.body")}</LegalText>
        <p className="mt-2 text-sm">
          <Link href="/licenses" className="underline underline-offset-4">
            {tl("nav.licenses")}
          </Link>
        </p>
      </PageSection>
      <PageSection title={t("yours.title")}>
        <LegalText>{t("yours.body")}</LegalText>
      </PageSection>
      <PageSection title={t("use.title")}>
        <LegalList items={t.raw("use.items") as string[]} />
      </PageSection>
      <PageSection title={t("cloud.title")}>
        <LegalText>{t("cloud.body")}</LegalText>
        <div className="mt-2 space-y-2">
          <LegalText>{t("cloud.limits")}</LegalText>
          <LegalText>{t("cloud.termination")}</LegalText>
        </div>
      </PageSection>
      <PageSection title={t("liability.title")}>
        <LegalText>{t("liability.body")}</LegalText>
      </PageSection>
      <PageSection title={t("changes.title")}>
        <LegalText>{t("changes.body")}</LegalText>
      </PageSection>
      <PageSection title={t("law.title")}>
        <LegalText>{t("law.body")}</LegalText>
      </PageSection>
      <PageSection title={t("contact.title")}>
        <LegalText>{t("contact.body", { email: c.privacyEmail })}</LegalText>
        <p className="mt-2 text-sm">
          <MailLink email={c.privacyEmail} /> ·{" "}
          <Link href="/support" className="underline underline-offset-4">
            {t("supportLink")}
          </Link>
        </p>
      </PageSection>
    </PageShell>
  );
}
