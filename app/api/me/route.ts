import { handle, json, playerSession } from "@/lib/http";
import { pollMe } from "@/lib/poll";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return handle(async () => {
    const s = await playerSession();
    if (!s) return json({ error: "signed-out", now: Date.now() }, 401);
    const r = await pollMe(new Service(), s, new URL(req.url).searchParams.get("v") ?? "");
    return json(r.body, r.status);
  });
}
