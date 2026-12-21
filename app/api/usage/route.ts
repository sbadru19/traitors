import { collectUsage, corsOrigin } from "@/lib/usage";

export const dynamic = "force-dynamic";

/** Always 204 with no body; names the origin back only when a site in USAGE_SITES lists it. */
function done(allowOrigin: string | null, preflight = false) {
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
  if (allowOrigin) {
    headers.set("Access-Control-Allow-Origin", allowOrigin);
    if (preflight) {
      headers.set("Access-Control-Allow-Methods", "POST");
      headers.set("Access-Control-Allow-Headers", "Content-Type");
      headers.set("Access-Control-Max-Age", "86400");
    }
  }
  return new Response(null, { status: 204, headers });
}

/**
 * Counts from the static game sites listed in USAGE_SITES, sent with navigator.sendBeacon.
 * Cross-origin on purpose, so it checks each site's own origins instead of sameOrigin(). Every
 * answer is the same.
 */
export async function POST(req: Request) {
  try {
    const { allowOrigin } = await collectUsage(req);
    return done(allowOrigin);
  } catch (e) {
    console.error("usage collect failed", e);
    return done(corsOrigin(req.headers.get("origin")));
  }
}

export function OPTIONS(req: Request) {
  return done(corsOrigin(req.headers.get("origin")), true);
}
