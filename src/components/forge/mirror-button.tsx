"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { RefreshCw } from "lucide-react";
import { forgeMirrorNowAction } from "@/server/actions/forge";

export function MirrorButton() {
  const t = useTranslations("ops.forge.repos");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setResult(null);
          const res = await forgeMirrorNowAction();
          setBusy(false);
          setResult({ ok: res.ok, text: res.ok ? t("mirrorQueued") : (res.error ?? t("mirrorFailed")) });
        }}
      >
        <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden /> {t("mirrorNow")}
      </Button>
      {result ? (
        <span className={result.ok ? "text-xs text-fg-muted" : "text-xs text-danger"} role="status">
          {result.text}
        </span>
      ) : null}
    </div>
  );
}
