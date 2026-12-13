import "server-only";
import { Alert, Button, PageHeader, PageShell, PageSection, Stat, StatGrid } from "@/components/ui";
import { forgeRepoCount, forgeDisk, forgeStatus, forgeError, forgeHealthy, forgePublicUrl } from "@/lib/forge";
import { CheckCircle2, GitBranch, HardDrive, History, Server, XCircle } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function ForgePage() {
  const t = await getTranslations("ops.forge");
  const format = await getFormatter();

  const [healthy, repos, disk, status, errorText] = await Promise.all([
    forgeHealthy(),
    forgeRepoCount(),
    forgeDisk(),
    forgeStatus(),
    forgeError(),
  ]);

  const gb = (v: number) => format.number(v / 1024 / 1024 / 1024, { maximumFractionDigits: 1 });
  const lastRun = status?.lastRun ? new Date(status.lastRun) : null;

  return (
    <PageShell>
      <PageHeader
        title={t("title")}
        description={t("description")}
        icon={<GitBranch />}
        actions={
          <Button asChild variant="secondary">
            <Link href={forgePublicUrl()} target="_blank" rel="noreferrer">
              {t("open")}
            </Link>
          </Button>
        }
      />

      <StatGrid cols={4}>
        <Stat
          label={t("stats.service")}
          value={healthy ? t("up") : t("down")}
          tone={healthy ? "success" : "danger"}
          icon={healthy ? <CheckCircle2 /> : <XCircle />}
          hint={t("stats.serviceHint")}
        />
        <Stat label={t("stats.repos")} value={repos} icon={<GitBranch />} hint={t("stats.reposHint")} />
        <Stat
          label={t("stats.disk")}
          value={disk ? t("stats.diskValue", { free: gb(disk.free), total: gb(disk.total) }) : t("unknown")}
          icon={<HardDrive />}
          tone={disk && disk.free / disk.total < 0.1 ? "warning" : "default"}
          hint={t("stats.diskHint")}
        />
        <Stat
          label={t("stats.lastMirror")}
          value={lastRun ? format.dateTime(lastRun, { dateStyle: "short", timeStyle: "short" }) : t("never")}
          icon={<History />}
          tone={status?.mirrorCode ? "warning" : "default"}
          hint={
            status
              ? t("stats.lastMirrorHint", { pushed: status.pushed ?? 0, failed: status.failed ?? 0, s: status.durationS ?? 0 })
              : t("stats.lastMirrorHintNone")
          }
        />
      </StatGrid>

      {errorText ? (
        <Alert tone="danger" title={t("lastError.title")}>
          <p className="text-sm">{t("lastError.description")}</p>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-2xs text-fg-muted">{errorText}</pre>
        </Alert>
      ) : null}

      <PageSection title={t("repos.title")} description={t("repos.description")}>
        <p className="text-sm text-fg-muted">{t("repos.body", { count: repos })}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <Link href={forgePublicUrl()} target="_blank" rel="noreferrer">
              <Server className="size-4" aria-hidden /> {t("open")}
            </Link>
          </Button>
        </div>
      </PageSection>
    </PageShell>
  );
}
