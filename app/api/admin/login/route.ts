import { cookies } from "next/headers";
import { z } from "zod";
import { ADMIN_COOKIE, adminKey, adminLogin } from "@/lib/admin";
import { bad, clientIp, handle, json, readJson, sameOrigin } from "@/lib/http";
import { cookieOptions } from "@/lib/session";

export const dynamic = "force-dynamic";

const loginSchema = z.object({ key: z.string().max(200) });

/** The site owner signs in to the game log with ADMIN_KEY. Wrong and rate-limited tries get the same answer. */
export function POST(req: Request) {
  return handle(async () => {
    if (!adminKey()) return bad("Not found.", 404);
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const { key } = loginSchema.parse(await readJson(req, 1_000));
    const r = await adminLogin(key, await clientIp());
    if (r === "off") return bad("Not found.", 404);
    if (r === "wrong" || r === "slow") return bad("That didn't work. Check the key, or wait an hour if you've tried several times.", 401);
    (await cookies()).set(ADMIN_COOKIE, r.token, cookieOptions);
    return json({ ok: true });
  });
}
