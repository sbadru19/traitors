import { cookies } from "next/headers";
import { adminFrom, adminKey } from "@/lib/admin";
import { bad, handle, json, sameOrigin } from "@/lib/http";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

/** Adds games that were already running before the log existed. Safe to press twice. */
export function POST() {
  return handle(async () => {
    if (!adminKey()) return bad("Not found.", 404);
    if (!(await sameOrigin())) return bad("Forbidden.", 403);
    const jar = await cookies();
    if (!adminFrom((n) => jar.get(n)?.value)) return bad("Sign in first.", 401);
    const { added } = await new Service().catchUpLog();
    return json({ ok: true, added });
  });
}
