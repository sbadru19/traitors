import { cookies } from "next/headers";
import { bad, clientIp, handle, json, readJson, sameOrigin } from "@/lib/http";
import { pinLogin } from "@/lib/join";
import { loginSchema } from "@/lib/schemas";
import { cookieOptions, HOST_COOKIE, sign } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A device signs in as a game's host with the game's address and its PIN. */
export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const { game, pin } = loginSchema.parse(await readJson(req));
    const r = await pinLogin(game, pin, await clientIp());
    if (r === "slow") return bad("Too many tries. Wait a minute.", 429);
    if (r === "wrong") return bad("That PIN doesn't open this game. Check the address and the six digits.", 401);
    (await cookies()).set(HOST_COOKIE, sign({ host: 1, g: r.gid }), cookieOptions);
    return json({ ok: true, id: r.gid });
  });
}
