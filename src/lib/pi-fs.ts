import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rm, stat, statfs, unlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { PiDirListing, PiEntry, PiEntryKind, PiFile, PiMount } from "./pi-fs-types";

// vmui runs on homepi, so the explorer browses the Pi's OWN filesystems directly
// (no bridge, no SSH). Every call is admin-only and audited — see
// src/server/actions/pi-files.ts. On the dev machine (Windows) there is nothing to
// browse and every function degrades to an empty result instead of throwing.

const READ_MAX = 512 * 1024; // bytes of a text file sent to the editor
const WRITE_MAX = 2 * 1024 * 1024; // bytes accepted on save
const LIST_MAX = 2000; // entries returned per directory

/** Never reachable through the explorer, whatever the mount table says. */
const DENY_PREFIXES = ["/proc", "/sys", "/dev", "/run", "/var/lib/docker", "/var/lib/containers", "/snap", "/var/lib/systemd"];

const REAL_FS = new Set([
  "ext2", "ext3", "ext4", "btrfs", "xfs", "f2fs", "vfat", "exfat", "msdos", "ntfs", "ntfs3", "jfs", "reiserfs", "udf",
  "iso9660", "squashfs", "overlay", "nfs", "nfs4", "cifs", "smb3", "fuseblk", "tmpfs", "ramfs",
]);

function denied(p: string): boolean {
  for (const d of DENY_PREFIXES) if (p === d || p.startsWith(`${d}/`)) return true;
  return false;
}

/** `VMUI_PI_ROOTS=/srv:/media` narrows (or, on a dev box, defines) what is browsable. */
function configuredRoots(): string[] {
  const raw = process.env.VMUI_PI_ROOTS;
  if (!raw) return [];
  return raw
    .split(process.platform === "win32" ? ";" : ":")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function diskUsage(path: string): Promise<{ total: number; free: number } | null> {
  try {
    const s = await statfs(path);
    return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) };
  } catch {
    return null;
  }
}

async function isRemovable(device: string): Promise<boolean> {
  if (!device.startsWith("/dev/")) return false;
  const name = basename(device).replace(/\d+$/, "");
  try {
    return (await readFile(`/sys/class/block/${name}/removable`, "utf8")).trim() === "1";
  } catch {
    return false;
  }
}

/** Mounted filesystems that make sense to browse, shortest path first. */
export async function piMounts(): Promise<PiMount[]> {
  const configured = configuredRoots();
  if (configured.length > 0) {
    const out: PiMount[] = [];
    for (const path of configured) {
      const abs = resolve(path);
      if (denied(abs)) continue;
      out.push({ path: abs, device: "configured", fstype: "configured", removable: false, ...((await diskUsage(abs)) ?? {}) });
    }
    return out;
  }
  if (process.platform === "win32") return []; // the explorer is a Pi feature
  try {
    const text = await readFile("/proc/mounts", "utf8");
    const seen = new Set<string>();
    const out: PiMount[] = [];
    for (const line of text.split("\n")) {
      const parts = line.split(" ");
      if (parts.length < 3) continue;
      const device = (parts[0] ?? "").replace(/\\040/g, " ");
      const path = (parts[1] ?? "").replace(/\\040/g, " ");
      const fstype = parts[2] ?? "";
      if (!path.startsWith("/") || !REAL_FS.has(fstype) || denied(path) || seen.has(path)) continue;
      seen.add(path);
      out.push({ path, device, fstype, removable: await isRemovable(device), ...((await diskUsage(path)) ?? {}) });
    }
    out.sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path));
    return out;
  } catch {
    return [];
  }
}

/**
 * Canonicalises a path and refuses anything outside the browsable filesystems.
 * Symlinks are resolved first, so a link inside `/srv` pointing at `/etc/shadow`
 * is rejected rather than followed.
 */
export async function resolvePiPath(input: string): Promise<string> {
  const abs = resolve(input);
  if (denied(abs)) throw new Error("That path is not browsable.");
  const real = await realpath(abs).catch(() => abs);
  if (denied(real)) throw new Error("That path is not browsable.");
  const mounts = await piMounts();
  if (mounts.length === 0) throw new Error("No browsable filesystem on this host.");
  const under = mounts.some((m) => real === m.path || (m.path === "/" ? real.startsWith("/") : real.startsWith(`${m.path}/`)));
  if (!under) throw new Error("That path is outside the browsable filesystems.");
  return real;
}

function kindOf(d: { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }): PiEntryKind {
  if (d.isDirectory()) return "dir";
  if (d.isFile()) return "file";
  if (d.isSymbolicLink()) return "symlink";
  return "other";
}

export async function listPiDir(dir: string): Promise<PiDirListing> {
  const real = await resolvePiPath(dir);
  const items = await readdir(real, { withFileTypes: true });
  const entries: PiEntry[] = [];
  for (const it of items.slice(0, LIST_MAX)) {
    const full = join(real, it.name);
    let size = 0;
    let mtime = 0;
    try {
      const s = await stat(full);
      size = s.size;
      mtime = s.mtimeMs;
    } catch {
      // unreadable entry (permissions): still listed, with zeros
    }
    entries.push({ name: it.name, path: full, kind: kindOf(it), size, mtime });
  }
  entries.sort((a, b) => {
    if (a.kind === "dir" && b.kind !== "dir") return -1;
    if (b.kind === "dir" && a.kind !== "dir") return 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
  const parent = real === "/" ? null : resolve(real, "..");
  return { path: real, parent: parent && parent !== real ? parent : null, entries, truncated: items.length > LIST_MAX };
}

export async function readPiFile(file: string): Promise<PiFile> {
  const real = await resolvePiPath(file);
  const s = await stat(real);
  if (!s.isFile()) throw new Error("Not a regular file.");
  const buf = await readFile(real);
  const head = buf.subarray(0, Math.min(buf.length, 8192));
  if (head.includes(0)) throw new Error("Binary file — not shown in the editor.");
  const truncated = buf.length > READ_MAX;
  return {
    path: real,
    text: (truncated ? buf.subarray(0, READ_MAX) : buf).toString("utf8"),
    size: buf.length,
    mtime: s.mtimeMs,
    sha256: createHash("sha256").update(buf).digest("hex"),
    truncated,
  };
}

export async function writePiFile(file: string, text: string, expectedSha256?: string): Promise<PiFile> {
  const real = await resolvePiPath(file);
  const buf = Buffer.from(text, "utf8");
  if (buf.length > WRITE_MAX) throw new Error(`Too large to save (${buf.length} bytes, limit ${WRITE_MAX}).`);
  if (expectedSha256) {
    const current = await readFile(real).catch(() => null);
    if (current) {
      const hash = createHash("sha256").update(current).digest("hex");
      if (hash !== expectedSha256) throw new Error("The file changed on disk since you opened it — reload before saving.");
    }
  }
  await writeFile(real, buf);
  const s = await stat(real);
  return {
    path: real,
    text,
    size: buf.length,
    mtime: s.mtimeMs,
    sha256: createHash("sha256").update(buf).digest("hex"),
    truncated: false,
  };
}

export async function makePiPath(dir: string): Promise<string> {
  const real = await resolvePiPath(dir);
  await mkdir(real, { recursive: false });
  return real;
}

/** Deletes one file, or an EMPTY directory. The name must be repeated as confirmation. */
export async function deletePiPath(target: string, confirmName: string): Promise<{ path: string; kind: PiEntryKind }> {
  const real = await resolvePiPath(target);
  if (real === "/") throw new Error("Refusing to delete the filesystem root.");
  const s = await stat(real);
  if (basename(real) !== confirmName) throw new Error("The confirmation name does not match.");
  if (s.isDirectory()) {
    if ((await readdir(real)).length > 0) throw new Error("Directory is not empty — empty it first (there is no recursive delete).");
    await rm(real, { recursive: false });
    return { path: real, kind: "dir" };
  }
  await unlink(real);
  return { path: real, kind: "file" };
}
