/**
 * Shared types for the Pi file explorer.
 *
 * Kept OUT of `pi-fs.ts` on purpose: that module starts with `import "server-only"`,
 * so client components may only import these shapes.
 */

export interface PiMount {
  /** Mount point, absolute POSIX path (e.g. `/`, `/srv/data`, `/media/usb0`). */
  path: string;
  device: string;
  fstype: string;
  removable: boolean;
  total?: number;
  free?: number;
}

export type PiEntryKind = "dir" | "file" | "symlink" | "other";

export interface PiEntry {
  name: string;
  path: string;
  kind: PiEntryKind;
  size: number;
  mtime: number;
}

export interface PiDirListing {
  path: string;
  parent: string | null;
  entries: PiEntry[];
  truncated: boolean;
}

export interface PiFile {
  path: string;
  text: string;
  size: number;
  mtime: number;
  sha256: string;
  truncated: boolean;
}

export interface PiActionResult<T> {
  ok: boolean;
  error?: string;
  data?: T;
}
