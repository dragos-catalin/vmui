import "server-only";
import { execFile } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import { promisify } from "node:util";

// Point-in-time restore of ONE forge repository (P11-01).
//
// It never writes over the live repo: restic unpacks the snapshot into
// /srv/data/forge/restore/<repo>-<ts>/… and the caller gets the path plus the restored tip,
// so the swap is a deliberate, inspected step (docs/git-forge.md) rather than a button that
// silently rewrites the forge.

const run = promisify(execFile);

const RESTIC_REPO = process.env.VMUI_FORGE_RESTIC ?? "/srv/data/restic";
const FORGE_ROOT = process.env.VMUI_FORGE_ROOT ?? "/srv/data/forge";
const REPOS = `${FORGE_ROOT}/git/repositories/dragos`;
const STAGING = `${FORGE_ROOT}/restore`;
const PASSWORD_FILE = process.env.VMUI_FORGE_RESTIC_PASS ?? "/srv/data/.restic-pass";

/** systemd gives a slim PATH, so resolve restic once instead of trusting $PATH. */
let resticBin: string | null = null;
async function restic(): Promise<string> {
  if (resticBin) return resticBin;
  for (const bin of ["restic", "/usr/local/bin/restic", "/usr/bin/restic"]) {
    try {
      await run(bin, ["version"], { timeout: 10_000 });
      resticBin = bin;
      return bin;
    } catch {
      // try the next candidate
    }
  }
  throw new Error("restic is not installed on this host");
}

export interface ForgeRestoreResult {
  repo: string;
  /** Absolute path of the restored bare repository (inside the staging directory). */
  path: string;
  /** Tip commit of the restored repo — the evidence that the restore is usable. */
  head: string;
  headDate: string;
  snapshot: string;
}

/** Restores `repo` from `snapshot` (default: the newest) into a fresh staging directory. */
export async function restoreForgeRepo(repo: string, snapshot = "latest"): Promise<ForgeRestoreResult> {
  if (!/^[A-Za-z0-9._-]+$/.test(repo)) throw new Error("Invalid repository name.");
  const known = await readdir(REPOS).catch(() => [] as string[]);
  const dir = `${repo}.git`;
  if (!known.includes(dir)) throw new Error(`The forge has no repository called "${repo}".`);

  const source = `${REPOS}/${dir}`;
  const staging = `${STAGING}/${repo}-${Date.now()}`;
  await mkdir(staging, { recursive: true });

  const bin = await restic();
  await run(
    bin,
    ["-r", RESTIC_REPO, "--password-file", PASSWORD_FILE, "restore", snapshot, "--target", staging, "--include", source],
    { timeout: 30 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 },
  );

  const path = `${staging}${source}`;
  let head = "";
  let headDate = "";
  try {
    const { stdout } = await run("git", ["-C", path, "log", "-1", "--format=%h%x09%cI"], { timeout: 20_000 });
    const [h = "", d = ""] = stdout.trim().split("\t");
    head = h;
    headDate = d;
  } catch {
    // counts as a failed restore: the caller shows the path so it can be inspected by hand
  }
  return { repo, path, head, headDate, snapshot };
}
