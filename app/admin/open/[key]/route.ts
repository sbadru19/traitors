import { NextResponse } from "next/server";
import { ADMIN_COOKIE, adminLogin } from "@/lib/admin";
import { clientIp } from "@/lib/http";
import { cookieOptions } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * The site owner's private link to the game log: the admin key is the last part of the address, so
 * a bookmark opens the log with nothing to type. A right key signs the browser in; any other
 * request lands on the sign-in form. Wrong keys count against the same hourly limit as the form.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string }> }) {
  const res = new NextResponse(null, {
    status: 303,
    headers: {
      location: "/admin",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex, nofollow",
    },
  });
  try {
    const { key } = await ctx.params;
    if (key.length <= 200) {
      const r = await adminLogin(key, await clientIp());
      if (typeof r === "object") res.cookies.set(ADMIN_COOKIE, r.token, cookieOptions);
    }
  } catch (e) {
    console.error("admin link sign-in failed", e);
  }
  return res;
}
