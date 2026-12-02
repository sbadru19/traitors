import { cookies } from "next/headers";
import { z } from "zod";
import { bad, clientIp, handle, json, readJson, sameOrigin } from "@/lib/http";
import { joinWithCode } from "@/lib/join";
import { cookieOptions, PLAYER_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const { code } = z.object({ code: z.string().max(20) }).parse(await readJson(req));
    const r = await joinWithCode(code, await clientIp());
    if (!r.ok) return bad(r.error, r.status);
    (await cookies()).set(PLAYER_COOKIE, r.token, cookieOptions);
    return json({ ok: true });
  });
}
