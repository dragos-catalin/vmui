import "server-only";
import { readdir, readFile, statfs } from "node:fs/promises";

// The git forge (Forgejo) runs on homepi; vmui runs on the same host, so this reads
// the forge's data directory and local health endpoint directly. On a dev machine with
// no /srv/data/forge everything degrades to zeros (never throws).
const FORGE_ROOT = process.env.VMUI_FORGE_ROOT ?? "/srv/data/forge";
const FORGE_REPOS = `${FORGE_ROOT}/git/repositories/dragos`;
const FORGE_STATUS = `${FORGE_ROOT}/status`;

export function forgePublicUrl(): string {
  return process.env.VMUI_FORGE_URL ?? "https://git.dragoscatalin.ro/";
}

export async function forgeHealthy(): Promise<boolean> {
  try {
    const res = await fetch("http://127.0.0.1:3000/api/healthz", { cache: "no-store", signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function forgeRepoCount(): Promise<number> {
  try {
    const entries = await readdir(FORGE_REPOS, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && e.name.endsWith(".git")).length;
  } catch {
    return 0;
  }
}

export async function forgeDisk(): Promise<{ total: number; free: number } | null> {
  try {
    const s = await statfs(FORGE_ROOT);
    return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) };
  } catch {
    return null;
  }
}

export interface ForgeStatus {
  lastRun?: string;
  mirrorCode?: number;
  pushed?: number;
  failed?: number;
  durationS?: number;
}

export async function forgeStatus(): Promise<ForgeStatus | null> {
  try {
    return JSON.parse(await readFile(`${FORGE_STATUS}/last-run.json`, "utf8")) as ForgeStatus;
  } catch {
    return null;
  }
}

export async function forgeError(): Promise<string | null> {
  try {
    return (await readFile(`${FORGE_STATUS}/last-error.txt`, "utf8")).slice(0, 4000);
  } catch {
    return null;
  }
}
