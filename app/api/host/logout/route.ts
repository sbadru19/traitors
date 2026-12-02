import { cookies } from "next/headers";
import { bad, handle, json, sameOrigin } from "@/lib/http";
import { HOST_COOKIE } from "@/lib/session";

/** Signs this device out of the host screen. Needs no session: it only clears the cookie. */
export function POST() {
  return handle(async () => {
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    (await cookies()).delete(HOST_COOKIE);
    return json({ ok: true });
  });
}
