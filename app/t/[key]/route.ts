import { NextResponse } from "next/server";
import { clientIp } from "@/lib/http";
import { keyLogin } from "@/lib/join";
import { cookieOptions, sign, TV_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The TV link: signs this screen in as the game's TV (watch only) and opens the TV view. */
export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const r = await keyLogin(`/t/${decodeURIComponent(key).slice(0, 60)}`, await clientIp()).catch(() => "wrong" as const);
  if (r === "slow" || r === "wrong") return NextResponse.redirect(new URL(r === "slow" ? "/tv?bad=slow" : "/tv?bad=1", req.url), 303);
  const res = NextResponse.redirect(new URL(`/${r.gid}/tv`, req.url), 303);
  res.cookies.set(TV_COOKIE, sign({ tv: 1, g: r.gid }), cookieOptions);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
