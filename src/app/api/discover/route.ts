import { API_VERSION, MIN_CLIENT } from "@/lib/api-version";
import { userCount } from "@/lib/auth";
import { NextResponse } from "next/server";
import { hostname } from "node:os";

export const dynamic = "force-dynamic";

/** The name a fresh app shows for this hub (the sign-in and pairing screens, then the header).
 *  `os.hostname()` is right on a machine someone owns — a Pi answers "homepi" — but inside a
 *  container it is literally "localhost" (Cloud Run sets HOSTNAME=localhost), which is what the App
 *  Store screenshots showed, so the demo hub sets VATRA_HUB_NAME instead. Anything unset or blank
 *  falls back, so an existing hub does not change behaviour. */
export function hubName(env: Record<string, string | undefined> = process.env): string {
  return env.VATRA_HUB_NAME?.trim() || hostname();
}

/** Unauthenticated identity card for autodiscovery (mDNS _vatra._tcp / _vmui._tcp → this).
 *  Nothing sensitive: `claimed` only tells a fresh app to show the setup-code screen. */
export async function GET() {
  const claimed = (await userCount().catch(() => 1)) > 0;
  return NextResponse.json(
    { app: "vmui", product: "vatra", host: hubName(), version: process.env.VATRA_VERSION ?? "", apiVersion: API_VERSION, minClient: MIN_CLIENT, claimed, pair: "/api/devices/pair" },
    { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } },
  );
}
