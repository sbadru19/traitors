import { NextResponse } from "next/server";
import { clientIp } from "@/lib/http";
import { keyLogin } from "@/lib/join";
import { cookieOptions, HOST_COOKIE, sign } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The host link: signs this device in as the game's host and opens the host screen. */
export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const r = await keyLogin(`/h/${decodeURIComponent(key).slice(0, 60)}`, await clientIp()).catch(() => "wrong" as const);
  if (r === "slow" || r === "wrong") return NextResponse.redirect(new URL(r === "slow" ? "/host?bad=slow" : "/host?bad=1", req.url), 303);
  const res = NextResponse.redirect(new URL(`/${r.gid}/host`, req.url), 303);
  res.cookies.set(HOST_COOKIE, sign({ host: 1, g: r.gid }), cookieOptions);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
