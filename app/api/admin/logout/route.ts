import { cookies } from "next/headers";
import { ADMIN_COOKIE, adminKey } from "@/lib/admin";
import { bad, handle, json, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Signs this device out of the game log. */
export function POST() {
  return handle(async () => {
    if (!adminKey()) return bad("Not found.", 404);
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    (await cookies()).delete(ADMIN_COOKIE);
    return json({ ok: true });
  });
}
