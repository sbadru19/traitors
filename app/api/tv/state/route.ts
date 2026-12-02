import { SLUG_RE } from "@/lib/engine";
import { handle, json } from "@/lib/http";
import { pollScreen } from "@/lib/poll";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

/** The living-room TV for the game named by `g`. No sign-in: the TV view carries only what the room may see. */
export function GET(req: Request) {
  return handle(async () => {
    const url = new URL(req.url);
    const g = (url.searchParams.get("g") ?? "").toLowerCase();
    if (!SLUG_RE.test(g)) return json({ error: "Which game?", now: Date.now() }, 400);
    const r = await pollScreen(new Service(), g, "tv", url.searchParams.get("v") ?? "");
    return json(r.body, r.status);
  });
}
