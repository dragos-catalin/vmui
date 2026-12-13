"use server";

import "server-only";
import { requireRole } from "@/lib/auth";
import { db } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";
import { ha } from "@/lib/home/ha-client";

// "Re-mirror now" from the web UI.
//
// The mirror pushes the WORKING COPIES on the PC, so it cannot run on the Pi. The command
// travels the same road the phone uses: vmui publishes to vmui/pc/cmd over the Pi's
// Mosquitto (HA is already connected), the Windows tray agent picks it up and triggers the
// SAME `forge-maintenance` task the 03:30 schedule runs — so the alerting, the heartbeat
// and the restic step behave identically to a scheduled run.

const PC_AGENT_SENSOR = "sensor.vmui_pc_agent";
const STALE_S = 90;

export async function pcAgentOnline(): Promise<boolean> {
  try {
    const s = await ha.state(PC_AGENT_SENSOR);
    const at = (s?.attributes as Record<string, unknown> | undefined)?.at;
    return s?.state === "online" && typeof at === "number" && Date.now() / 1000 - at < STALE_S;
  } catch {
    return false;
  }
}

export async function forgeMirrorNowAction(): Promise<{ ok: boolean; error?: string }> {
  let me;
  try {
    me = await requireRole("admin");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Not authorized" };
  }
  if (!me) return { ok: false, error: "Sign in first — auth is not enabled on this instance." };

  if (!(await pcAgentOnline())) {
    return { ok: false, error: "The PC agent is not online — the mirror runs on the PC's working copies, so the PC has to be on." };
  }

  const id = Math.random().toString(36).slice(2, 10);
  const payload = JSON.stringify({ id, action: "forge_mirror", at: Math.floor(Date.now() / 1000) });
  try {
    await ha.callService("mqtt", "publish", { topic: "vmui/pc/cmd", payload, qos: 1 });
    await db.insert(auditLog).values({ accountId: null, action: "forge.mirror", target: "pc-agent", status: "ok", message: `by ${me.id}` });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.insert(auditLog).values({ accountId: null, action: "forge.mirror", target: "pc-agent", status: "error", message: message.slice(0, 300) });
    return { ok: false, error: message };
  }
}
