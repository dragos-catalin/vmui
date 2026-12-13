"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button, EmptyState, Input, Textarea } from "@/components/ui";
import { ArrowUp, FileText, Folder, FolderPlus, HardDrive, RefreshCw, Save, Trash2 } from "lucide-react";
import { deletePiPathAction, listPiDirAction, makePiDirAction, piDisksAction, readPiFileAction, writePiFileAction } from "@/server/actions/pi-files";
import type { PiDirListing, PiFile, PiMount } from "@/lib/pi-fs-types";

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function FileExplorer() {
  const t = useTranslations("ops.forge.files");

  const [disks, setDisks] = useState<PiMount[]>([]);
  const [cwd, setCwd] = useState<string | null>(null);
  const [listing, setListing] = useState<PiDirListing | null>(null);
  const [open, setOpen] = useState<PiFile | null>(null);
  const [text, setText] = useState("");
  const [filter, setFilter] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const dirty = open !== null && text !== open.text;

  const loadDir = useCallback(async (path: string) => {
    setBusy(true);
    setError(null);
    const res = await listPiDirAction(path);
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? t("loadFailed"));
      return;
    }
    setListing(res.data);
    setCwd(res.data.path);
    setOpen(null);
    setConfirmName("");
  }, [t]);

  useEffect(() => {
    void (async () => {
      const res = await piDisksAction();
      if (!res.ok || !res.data) {
        setError(res.error ?? t("loadFailed"));
        return;
      }
      setDisks(res.data);
      const first = res.data[0];
      if (first) await loadDir(first.path);
    })();
  }, [loadDir, t]);

  const openFile = useCallback(async (path: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await readPiFileAction(path);
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? t("loadFailed"));
      return;
    }
    setOpen(res.data);
    setText(res.data.text);
  }, [t]);

  const save = useCallback(async () => {
    if (!open) return;
    setBusy(true);
    setError(null);
    const res = await writePiFileAction({ path: open.path, text, sha256: open.sha256 });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? t("saveFailed"));
      return;
    }
    setOpen(res.data);
    setText(res.data.text);
    setNotice(t("saved"));
  }, [open, t, text]);

  const remove = useCallback(async (path: string) => {
    setBusy(true);
    setError(null);
    const res = await deletePiPathAction({ path, confirm: confirmName });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t("deleteFailed"));
      return;
    }
    setConfirmName("");
    if (cwd) await loadDir(cwd);
  }, [confirmName, cwd, loadDir, t]);

  const newFolder = useCallback(async () => {
    const name = window.prompt(t("newFolderPrompt"));
    if (!name || !cwd) return;
    setBusy(true);
    const res = await makePiDirAction({ path: `${cwd}/${name}` });
    setBusy(false);
    if (!res.ok) setError(res.error ?? t("loadFailed"));
    else await loadDir(cwd);
  }, [cwd, loadDir, t]);

  const visible = useMemo(() => {
    const entries = listing?.entries ?? [];
    if (!filter.trim()) return entries;
    const needle = filter.trim().toLowerCase();
    return entries.filter((e) => e.name.toLowerCase().includes(needle));
  }, [filter, listing]);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <HardDrive className="size-4 text-muted-foreground" aria-hidden />
          {disks.map((d) => (
            <Button key={d.path} size="sm" variant={cwd?.startsWith(d.path) ? "primary" : "secondary"} onClick={() => void loadDir(d.path)}>
              {d.path}
              {d.removable ? " ★" : ""}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled={!listing?.parent || busy} onClick={() => listing?.parent && void loadDir(listing.parent)}>
            <ArrowUp /> {t("up")}
          </Button>
          <Button size="sm" variant="secondary" disabled={!cwd || busy} onClick={() => cwd && void loadDir(cwd)}>
            <RefreshCw /> {t("refresh")}
          </Button>
          <Button size="sm" variant="secondary" disabled={!cwd || busy} onClick={() => void newFolder()}>
            <FolderPlus /> {t("newFolder")}
          </Button>
        </div>
        <p className="font-mono text-xs break-all text-muted-foreground">{cwd ?? "—"}</p>
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("filter")} aria-label={t("filter")} />
        {listing?.truncated ? <Alert tone="warning">{t("truncated")}</Alert> : null}
        <ul className="max-h-[28rem] divide-y overflow-auto rounded-md border">
          {visible.map((e) => (
            <li key={e.path} className="flex items-center gap-2 px-3 py-2">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onClick={() => (e.kind === "dir" ? void loadDir(e.path) : void openFile(e.path))}
              >
                {e.kind === "dir" ? <Folder className="size-4 shrink-0" aria-hidden /> : <FileText className="size-4 shrink-0" aria-hidden />}
                <span className="truncate">{e.name}</span>
              </button>
              <span className="shrink-0 text-xs text-muted-foreground">{e.kind === "dir" ? "" : humanSize(e.size)}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t("delete")}
                disabled={busy}
                onClick={() => void remove(e.path)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
          {visible.length === 0 ? (
            <li className="p-6">
              <EmptyState title={t("empty")} />
            </li>
          ) : null}
        </ul>
      </section>

      <section className="space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {notice ? <Alert tone="success">{notice}</Alert> : null}
        {open ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs break-all">{open.path}</p>
              <div className="flex items-center gap-2">
                {dirty ? <span className="text-xs text-muted-foreground">{t("unsaved")}</span> : null}
                <Button size="sm" disabled={!dirty || busy} onClick={() => void save()}>
                  <Save /> {t("save")}
                </Button>
              </div>
            </div>
            {open.truncated ? <Alert tone="warning">{t("fileTruncated")}</Alert> : null}
            <Textarea
              className="min-h-[28rem] font-mono text-xs"
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNotice(null);
              }}
              aria-label={open.path}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={t("confirmName")} aria-label={t("confirmName")} />
              <Button size="sm" variant="secondary" disabled={confirmName !== open.path.split("/").pop() || busy} onClick={() => void remove(open.path)}>
                <Trash2 /> {t("delete")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("deleteHint")}</p>
          </>
        ) : (
          <EmptyState title={t("pickFile")} />
        )}
      </section>
    </div>
  );
}
