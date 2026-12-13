import "server-only";
import { PageHeader, PageShell } from "@/components/ui";
import { FileCode2 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { FileExplorer } from "@/components/forge/file-explorer";

export const dynamic = "force-dynamic";

export default async function ForgeFilesPage() {
  const t = await getTranslations("ops.forge.files");
  return (
    <PageShell>
      <PageHeader title={t("title")} description={t("description")} icon={<FileCode2 />} />
      <FileExplorer />
    </PageShell>
  );
}
