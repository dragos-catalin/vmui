import "server-only";
import { execFile } from "node:child_process";
import { readdir, readFile, statfs } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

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
  resticHost?: ForgeResticCopy;
  stick?: ForgeResticCopy;
  offsite?: ForgeResticCopy;
}

/** One of the two copies the PC produces (H: drive, weekly stick); the Pi can only read what the heartbeat carries. */
export interface ForgeResticCopy {
  present: boolean;
  snapshots: number;
  lastSnapshot?: string | null;
  drive?: string | null;
}

export interface ForgeRepo {
  name: string;
  path: string;
  head: string;
  date: string;
  subject: string;
}

/**
 * Every mirrored repository with its current tip. The forge stores bare repos, so this
 * asks git directly; 98 repos at 8 at a time keeps a page load under a second.
 */
export async function forgeRepos(): Promise<ForgeRepo[]> {
  let names: string[];
  try {
    const entries = await readdir(FORGE_REPOS, { withFileTypes: true });
    names = entries.filter((e) => e.isDirectory() && e.name.endsWith(".git")).map((e) => e.name);
  } catch {
    return [];
  }
  const queue = [...names];
  const out: ForgeRepo[] = [];
  const name = (n: string) => n.replace(/\.git$/, "");
  const worker = async () => {
    for (;;) {
      const dir = queue.shift();
      if (!dir) return;
      const path = `${FORGE_REPOS}/${dir}`;
      try {
        const { stdout } = await run("git", ["-C", path, "log", "-1", "--format=%h%x09%cI%x09%s"], { timeout: 5000 });
        const [head = "", date = "", ...rest] = stdout.trim().split("\t");
        out.push({ name: name(dir), path, head, date, subject: rest.join(" ").slice(0, 140) });
      } catch {
        out.push({ name: name(dir), path, head: "", date: "", subject: "" });
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  out.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name) : a.date < b.date ? 1 : -1));
  return out;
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
