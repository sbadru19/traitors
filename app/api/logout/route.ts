import { cookies } from "next/headers";
import { bad, handle, json, sameOrigin } from "@/lib/http";
import { PLAYER_COOKIE } from "@/lib/session";

export function POST() {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    (await cookies()).delete(PLAYER_COOKIE);
    return json({ ok: true });
  });
}
