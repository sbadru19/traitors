import { bad, handle, json, playerSession, readJson, sameOrigin } from "@/lib/http";
import { playerActionSchema } from "@/lib/schemas";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const s = await playerSession();
    if (!s) return bad("Sign in with your code first.", 401);
    const svc = new Service();
    if (!(await svc.allow("act", s.p, 40, 60))) return bad("Slow down a little.", 429);
    const action = playerActionSchema.parse(await readJson(req));
    await svc.playerAction(s.g, s.p, action, Date.now(), s.s ?? 0);
    return json({ ok: true });
  });
}
