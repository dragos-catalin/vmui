"use server";

import "server-only";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { db } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";
import { deletePiPath, listPiDir, makePiPath, piMounts, readPiFile, writePiFile } from "@/lib/pi-fs";
import type { PiActionResult, PiDirListing, PiEntry, PiFile, PiMount } from "@/lib/pi-fs-types";

// The explorer touches the Pi's real filesystem, so it is admin-only and every
// mutation lands in audit_log. Reads are not audited (they would drown the log).

const pathSchema = z.string().trim().min(1).max(4096);

type Guard = { userId: string } | { error: string };

async function guard(): Promise<Guard> {
  try {
    const me = await requireRole("admin");
    if (!me) return { error: "Sign in first — auth is not enabled on this instance." };
    return { userId: me.id };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Not authorized" };
  }
}

function failure(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export async function piDisksAction(): Promise<PiActionResult<PiMount[]>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  try {
    return { ok: true, data: await piMounts() };
  } catch (err) {
    return { ok: false, error: failure(err, "Failed to read the mount table.") };
  }
}

export async function listPiDirAction(dir: string): Promise<PiActionResult<PiDirListing>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = pathSchema.safeParse(dir);
  if (!parsed.success) return { ok: false, error: "Invalid path." };
  try {
    return { ok: true, data: await listPiDir(parsed.data) };
  } catch (err) {
    return { ok: false, error: failure(err, "Failed to list that directory.") };
  }
}

export async function readPiFileAction(path: string): Promise<PiActionResult<PiFile>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = pathSchema.safeParse(path);
  if (!parsed.success) return { ok: false, error: "Invalid path." };
  try {
    return { ok: true, data: await readPiFile(parsed.data) };
  } catch (err) {
    return { ok: false, error: failure(err, "Failed to read that file.") };
  }
}

const writeSchema = z.object({
  path: pathSchema,
  text: z.string().max(2_000_000),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});

export async function writePiFileAction(input: z.infer<typeof writeSchema>): Promise<PiActionResult<PiFile>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = writeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  try {
    const file = await writePiFile(parsed.data.path, parsed.data.text, parsed.data.sha256);
    await db.insert(auditLog).values({
      accountId: null,
      action: "pi.file.write",
      target: file.path,
      status: "ok",
      message: `${file.size} bytes by ${g.userId}`,
    });
    return { ok: true, data: file };
  } catch (err) {
    const message = failure(err, "Failed to save.");
    await db.insert(auditLog).values({
      accountId: null,
      action: "pi.file.write",
      target: parsed.data.path,
      status: "error",
      message: message.slice(0, 500),
    });
    return { ok: false, error: message };
  }
}

const mkdirSchema = z.object({ path: pathSchema });

export async function makePiDirAction(input: z.infer<typeof mkdirSchema>): Promise<PiActionResult<string>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = mkdirSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid path." };
  try {
    const path = await makePiPath(parsed.data.path);
    await db.insert(auditLog).values({ accountId: null, action: "pi.dir.create", target: path, status: "ok", message: `by ${g.userId}` });
    return { ok: true, data: path };
  } catch (err) {
    const message = failure(err, "Failed to create the directory.");
    await db.insert(auditLog).values({
      accountId: null,
      action: "pi.dir.create",
      target: parsed.data.path,
      status: "error",
      message: message.slice(0, 500),
    });
    return { ok: false, error: message };
  }
}

const deleteSchema = z.object({ path: pathSchema, confirm: z.string().min(1).max(255) });

export async function deletePiPathAction(input: z.infer<typeof deleteSchema>): Promise<PiActionResult<PiEntry["kind"]>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid deletion request." };
  try {
    const res = await deletePiPath(parsed.data.path, parsed.data.confirm);
    await db.insert(auditLog).values({ accountId: null, action: "pi.delete", target: res.path, status: "ok", message: `${res.kind} by ${g.userId}` });
    return { ok: true, data: res.kind };
  } catch (err) {
    const message = failure(err, "Failed to delete.");
    await db.insert(auditLog).values({
      accountId: null,
      action: "pi.delete",
      target: parsed.data.path,
      status: "error",
      message: message.slice(0, 500),
    });
    return { ok: false, error: message };
  }
}
