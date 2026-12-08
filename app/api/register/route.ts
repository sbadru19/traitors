import { cookies } from "next/headers";
import { bad, clientIp, handle, json, playerSession, readJson, sameOrigin } from "@/lib/http";
import { registerGuest } from "@/lib/join";
import { registerSchema } from "@/lib/schemas";
import { cookieOptions, PLAYER_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A guest signing up at a game's door: their name becomes a seat, and this phone holds it. */
export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const { game, name } = registerSchema.parse(await readJson(req));
    const r = await registerGuest(game, name, await clientIp(), await playerSession());
    if (!r.ok) return bad(r.error, r.status);
    (await cookies()).set(PLAYER_COOKIE, r.token, cookieOptions);
    return json({ ok: true });
  });
}
