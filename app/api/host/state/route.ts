import { handle, hostSession, json } from "@/lib/http";
import { pollScreen } from "@/lib/poll";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return handle(async () => {
    const s = await hostSession();
    if (!s) return json({ error: "Host sign-in required.", now: Date.now() }, 401);
    const r = await pollScreen(new Service(), s.g, "host", new URL(req.url).searchParams.get("v") ?? "");
    return json(r.body, r.status);
  });
}
