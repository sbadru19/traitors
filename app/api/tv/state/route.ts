import { handle, json, tvSession } from "@/lib/http";
import { pollScreen } from "@/lib/poll";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

/** The living-room TV. A TV or host sign-in, but only what the room may see. */
export function GET(req: Request) {
  return handle(async () => {
    const s = await tvSession();
    if (!s) return json({ error: "Sign-in required.", now: Date.now() }, 401);
    const r = await pollScreen(new Service(), s.g, "tv", new URL(req.url).searchParams.get("v") ?? "");
    return json(r.body, r.status);
  });
}
