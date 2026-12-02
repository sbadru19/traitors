import { NextResponse } from "next/server";
import { clientIp } from "@/lib/http";
import { joinWithCode } from "@/lib/join";
import { cookieOptions, PLAYER_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The link in the guest's text: sign in with the code, then go straight to the phone view. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let r;
  try {
    r = await joinWithCode(decodeURIComponent(code).slice(0, 20), await clientIp());
  } catch (e) {
    console.error(e);
    r = { ok: false as const, status: 500, error: "" };
  }
  if (!r.ok) {
    const to = new URL(r.status === 429 ? "/?bad=slow" : r.status === 403 ? "/?out=1" : "/?bad=1", req.url);
    return NextResponse.redirect(to, 303);
  }
  const res = NextResponse.redirect(new URL("/play", req.url), 303);
  res.cookies.set(PLAYER_COOKIE, r.token, cookieOptions);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
