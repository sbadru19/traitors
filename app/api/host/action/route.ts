import { cookies } from "next/headers";
import { bad, handle, hostSession, json, readJson, sameOrigin } from "@/lib/http";
import { hostActionSchema, hostEnvelopeSchema } from "@/lib/schemas";
import { Service } from "@/lib/service";
import { HOST_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const s = await hostSession();
    if (!s) return bad("Host sign-in required.", 401);
    const body = await readJson(req, 20_000);
    const action = hostActionSchema.parse(body);
    const { expectV } = hostEnvelopeSchema.parse(body);
    const svc = new Service();
    if (action.type === "game.new") {
      const g = await svc.resetGame(s.g, action.names, undefined, Date.now(), expectV);
      return json({ ok: true, rev: `${g.id}:${g.rev ?? 0}` });
    }
    if (action.type === "game.end") {
      await svc.deleteGame(s.g);
      (await cookies()).delete(HOST_COOKIE);
      return json({ ok: true, ended: true });
    }
    const out = await svc.hostAction(s.g, action, undefined, Date.now(), expectV);
    return json({ ok: true, narration: out.narration ?? null, rev: `${out.state.id}:${out.state.rev ?? 0}` });
  });
}
