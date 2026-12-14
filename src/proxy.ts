import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/invite", // family invitation links: the invitee has no account yet
  "/api/v1",
  "/api/esp",   // ESP32 display: token-authenticated, no session cookie
  "/api/firmware", // ESP32 product firmware + manifests (MIT, published): boards OTA from here, ESP Web Tools installs from here
  "/api/turzx", // Turzx desk screen renderer: same shared token
  "/api/display", // Nest Hub kiosk API: kiosk cookie from a one-time code (/api/display/session) or a header token
  "/api/desktop", // Tauri desktop app: same shared token
  "/api/lights", // light registry for desktop / PC bridge / phone: shared token or vmd_ device token (espAuthorized)
  "/display", // Nest Hub kiosk page: gated by the kiosk cookie inside the page
  "/api/copilot", // agent-harness hooks -> physical signals: same shared token
  "/api/nutrition", // codai phone assistant posts meals: same shared token (espAuthorized)
  "/api/pc/wake",   // Wake-on-LAN from HA / phone / desk button: same shared token
  "/api/mcp", // MCP action server for codai phone/desktop: bearer vmui_* operator key
  "/api/discover", // autodiscovery identity card (mDNS _vmui._tcp points here)
  "/api/devices", // pairing: /pair is open (rate-limited); the rest checks session OR device token itself
  "/api/notify", // notification centre: session OR device token OR shared token, checked per route
  "/api/hooks", // inbound webhooks (Tailscale Funnel): HMAC-signed, checked per route
  "/api/backup/restore", // unclaimed hub: setup code; claimed: owner session, checked in the route
  "/setup/restore", // fresh hub: restore instead of claim; the page redirects once claimed
  "/privacy", // P11-01 legal pages: stores and visitors must read them without an account
  "/legal",
  "/licenses",
  "/terms", // store Terms-of-Service URL
  "/support", // store support URL + in-app help link
  "/account/delete",
  "/.well-known/security.txt", // RFC 9116
  "/_next",
  "/icons",
  "/favicon",
  "/manifest.webmanifest",
  "/sw.js",
];

function isPublic(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const h = new Headers(req.headers);
  h.set("x-vmui-path", pathname);
  if (pathname === "/display") {
    // the root layout reads this to skip the app shell (sidebar, palette, SW…) on the Nest Hub
    h.set("x-vmui-kiosk", "1");
    return NextResponse.next({ request: { headers: h } });
  }
  if (isPublic(pathname)) return NextResponse.next({ request: { headers: h } });
  const session = req.cookies.get("vmui_session");
  if (!session) {
    const url = req.nextUrl.clone();
    url.pathname = "/sign-in";
    return NextResponse.redirect(url);
  }
  return NextResponse.next({ request: { headers: h } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
