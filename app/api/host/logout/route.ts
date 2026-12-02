import { cookies } from "next/headers";
import { bad, handle, json, sameOrigin } from "@/lib/http";
import { HOST_COOKIE, TV_COOKIE } from "@/lib/session";

/** Signs this device out of both the host panel and the TV. Needs no session: it only clears cookies. */
export function POST() {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const c = await cookies();
    c.delete(HOST_COOKIE);
    c.delete(TV_COOKIE);
    return json({ ok: true });
  });
}
