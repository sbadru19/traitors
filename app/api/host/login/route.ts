import { cookies } from "next/headers";
import { bad, clientIp, handle, json, readJson, sameOrigin } from "@/lib/http";
import { keyLogin } from "@/lib/join";
import { loginSchema } from "@/lib/schemas";
import { cookieOptions, HOST_COOKIE, sign, TV_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A device signs in by pasting its host or TV link (or just the key in it). The link decides which. */
export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const { key } = loginSchema.parse(await readJson(req));
    const r = await keyLogin(key, await clientIp());
    if (r === "slow") return bad("Too many tries. Wait a minute.", 429);
    if (r === "wrong") return bad("That link doesn't open any game. Check it, or ask the host for theirs.", 401);
    const c = await cookies();
    if (r.role === "host") c.set(HOST_COOKIE, sign({ host: 1, g: r.gid }), cookieOptions);
    else c.set(TV_COOKIE, sign({ tv: 1, g: r.gid }), cookieOptions);
    return json({ ok: true, id: r.gid, role: r.role });
  });
}
