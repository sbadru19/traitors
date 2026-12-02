import { cookies } from "next/headers";
import { bad, clientIp, handle, ipBucket, json, readJson, sameOrigin } from "@/lib/http";
import { createGameSchema } from "@/lib/schemas";
import { Service } from "@/lib/service";
import { cookieOptions, HOST_COOKIE, sign } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Games one address may create in an hour, and the whole site may. Nobody needs more than a few. */
const PER_IP_HOUR = 6;
const SITE_HOUR = 120;

/** The setup wizard's one request: a new game under a free slug. The device that made it is its host. */
export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const svc = new Service();
    const who = ipBucket(await clientIp());
    if (!(await svc.allow("create", who, PER_IP_HOUR, 3600))) return bad("That's a lot of games for one hour. Try again later.", 429);
    if (!(await svc.allow("create", "all", SITE_HOUR, 3600))) return bad("The castle is full right now. Try again in a little while.", 429);
    const { slug, names, settings } = createGameSchema.parse(await readJson(req, 20_000));
    const g = await svc.createGame({ slug, names, settings });
    (await cookies()).set(HOST_COOKIE, sign({ host: 1, g: g.id }), cookieOptions);
    return json({ ok: true, id: g.id, host: `/h/${g.hostKey}`, tv: `/t/${g.tvKey}` });
  });
}
