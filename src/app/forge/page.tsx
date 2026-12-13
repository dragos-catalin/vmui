import "server-only";
import { Alert, Button, PageHeader, PageShell, PageSection, Stat, StatGrid } from "@/components/ui";
import { forgeRepoCount, forgeDisk, forgeStatus, forgeError, forgeHealthy, forgePublicUrl, forgeRepos } from "@/lib/forge";
import { CheckCircle2, Cloud, GitBranch, HardDrive, History, Server, XCircle } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { MirrorButton } from "@/components/forge/mirror-button";
import { RestorePanel } from "@/components/forge/restore-panel";

export const dynamic = "force-dynamic";

export default async function ForgePage() {
  const t = await getTranslations("ops.forge");
  const format = await getFormatter();

  const [healthy, repos, disk, status, errorText, repoList] = await Promise.all([
    forgeHealthy(),
    forgeRepoCount(),
    forgeDisk(),
    forgeStatus(),
    forgeError(),
    forgeRepos(),
  ]);

  const gb = (v: number) => format.number(v / 1024 / 1024 / 1024, { maximumFractionDigits: 1 });
  const lastRun = status?.lastRun ? new Date(status.lastRun) : null;
  const when = (iso?: string | null) => (iso ? format.dateTime(new Date(iso), { dateStyle: "short", timeStyle: "short" }) : t("never"));

  // 3-2-1: three copies, two media, one offsite. The Pi can only see its own copy, so the
  // H: drive and the stick arrive in the heartbeat the nightly task pushes here.
  const githubOk = status !== null && status.mirrorCode === 0;
  const piOk = healthy && repos > 0;
  const hdd = status?.resticHost;
  const stick = status?.stick;
  const offsite = status?.offsite;

  return (
    <PageShell>
      <PageHeader
        title={t("title")}
        description={t("description")}
        icon={<GitBranch />}
        actions={
          <div className="flex items-center gap-2">
            <MirrorButton />
            <Button asChild variant="secondary">
              <Link href={forgePublicUrl()} target="_blank" rel="noreferrer">
                {t("open")}
              </Link>
            </Button>
          </div>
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

      <PageSection title={t("copies.title")} description={t("copies.description")}>
        <StatGrid cols={4}>
          <Stat
            label={t("copies.github")}
            value={githubOk ? t("up") : t("down")}
            tone={githubOk ? "success" : "danger"}
            icon={githubOk ? <CheckCircle2 /> : <XCircle />}
            hint={status ? t("copies.githubHint", { pushed: status.pushed ?? 0, failed: status.failed ?? 0 }) : t("copies.noRun")}
          />
          <Stat
            label={t("copies.pi")}
            value={piOk ? t("up") : t("down")}
            tone={piOk ? "success" : "danger"}
            icon={piOk ? <CheckCircle2 /> : <XCircle />}
            hint={t("copies.piHint", { count: repos })}
          />
          <Stat
            label={t("copies.hdd")}
            value={hdd?.present ? t("copies.snapshots", { count: hdd.snapshots }) : t("down")}
            tone={hdd?.present && hdd.snapshots > 0 ? "success" : "warning"}
            icon={<HardDrive />}
            hint={hdd?.present ? t("copies.lastAt", { when: when(hdd.lastSnapshot) }) : t("copies.driveMissing", { drive: "H:" })}
          />
          <Stat
            label={t("copies.stick")}
            value={stick?.present ? t("copies.snapshots", { count: stick.snapshots }) : t("copies.unplugged")}
            tone={stick?.present ? "success" : "warning"}
            icon={<HardDrive />}
            hint={stick?.present ? t("copies.lastAt", { when: when(stick.lastSnapshot) }) : t("copies.stickHint")}
          />
          <Stat
            label={t("copies.offsite")}
            value={offsite?.present ? t("copies.snapshots", { count: offsite.snapshots }) : t("copies.unconfigured")}
            tone={offsite?.present && offsite.snapshots > 0 ? "success" : "warning"}
            icon={<Cloud />}
            hint={offsite?.present ? t("copies.lastAt", { when: when(offsite.lastSnapshot) }) : t("copies.offsiteHint")}
          />
        </StatGrid>
        {offsite?.present && offsite.snapshots > 0 ? null : (
          <Alert tone="warning" className="mt-3">
            {t("copies.offsiteMissing")}
          </Alert>
        )}
      </PageSection>

      <PageSection title={t("repos.title")} description={t("repos.description")}>
        <p className="text-sm text-fg-muted">{t("repos.body", { count: repos })}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <Link href={forgePublicUrl()} target="_blank" rel="noreferrer">
              <Server className="size-4" aria-hidden /> {t("open")}
            </Link>
          </Button>
        </div>
        <ul className="mt-4 divide-y rounded-md border">
          {repoList.slice(0, 25).map((r) => (
            <li key={r.name} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-mono">{r.name}</span>
              <span className="shrink-0 font-mono text-xs text-fg-muted">{r.head || "—"}</span>
              <span className="hidden shrink-0 text-xs text-fg-muted sm:block">{r.date ? r.date.slice(0, 10) : "—"}</span>
              <span className="hidden min-w-0 flex-[2] truncate text-xs text-fg-muted lg:block">{r.subject}</span>
            </li>
          ))}
        </ul>
      </PageSection>

      <PageSection title={t("restore.title")} description={t("restore.description")}>
        <RestorePanel repos={repoList.map((r) => r.name)} />
      </PageSection>
    </PageShell>
  );
}
