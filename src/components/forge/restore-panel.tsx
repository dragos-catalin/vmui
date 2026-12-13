"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button, Input } from "@/components/ui";
import { RotateCcw } from "lucide-react";
import { forgeRestoreAction } from "@/server/actions/forge";

export function RestorePanel({ repos }: { repos: string[] }) {
  const t = useTranslations("ops.forge.restore");
  const [repo, setRepo] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string; path?: string; head?: string } | null>(null);

  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-muted">{t("hint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          list="forge-repos"
          value={repo}
          onChange={(e) => {
            setRepo(e.target.value);
            setOutcome(null);
          }}
          placeholder={t("placeholder")}
          aria-label={t("placeholder")}
          className="max-w-xs"
        />
        <datalist id="forge-repos">
          {repos.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
        <Button
          variant="secondary"
          disabled={busy || repo.trim() === ""}
          onClick={async () => {
            setBusy(true);
            setOutcome(null);
            const res = await forgeRestoreAction({ repo: repo.trim() });
            setBusy(false);
            if (!res.ok || !res.result) {
              setOutcome({ ok: false, text: res.error ?? t("failed") });
              return;
            }
            setOutcome({
              ok: Boolean(res.result.head),
              text: res.result.head ? t("done", { repo: res.result.repo, head: res.result.head, when: res.result.headDate.slice(0, 16).replace("T", " ") }) : t("emptyHead"),
              path: res.result.path,
              head: res.result.head,
            });
          }}
        >
          <RotateCcw className={busy ? "animate-spin" : undefined} aria-hidden /> {t("run")}
        </Button>
      </div>
      {outcome ? (
        <>
          <Alert tone={outcome.ok ? "success" : "warning"}>{outcome.text}</Alert>
          {outcome.path ? <p className="font-mono text-xs break-all text-fg-muted">{outcome.path}</p> : null}
          {outcome.ok ? <p className="text-xs text-fg-muted">{t("swapHint")}</p> : null}
        </>
      ) : null}
    </div>
  );
}
