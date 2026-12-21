import type { GameLogView } from "./gamelog";
import { ipBucket } from "./http";
import { Service } from "./service";
import type { Store } from "./store";
import { readUsage, type UsageLog } from "./usage";
import { adminKeyTag, keysMatch, sign, verify } from "./session";

/** The site owner's cookie for /admin. A name and payload no host or player cookie shares. */
export const ADMIN_COOKIE = "ft_admin";
const ROLE = "site-admin";
const MIN_KEY_LENGTH = 16;
/** Wrong keys one address may send in an hour. */
const PER_IP_HOUR = 5;

/** The admin key, or null when it is unset or too short to trust: then the log page and its API stay shut. */
export function adminKey(): string | null {
  const k = process.env.ADMIN_KEY ?? "";
  return k.length >= MIN_KEY_LENGTH ? k : null;
}

/** A signed admin session, bound to the key in force now. */
export function adminToken(): string {
  const key = adminKey();
  if (!key) throw new Error("ADMIN_KEY is not set.");
  return sign({ role: ROLE, k: adminKeyTag(key) });
}

/** True when the request carries a valid admin cookie for the current key. */
export function adminFrom(read: (name: string) => string | undefined): boolean {
  const key = adminKey();
  if (!key) return false;
  const s = verify<{ role?: unknown; k?: unknown; g?: unknown; p?: unknown; host?: unknown }>(read(ADMIN_COOKIE));
  if (!s || s.role !== ROLE || typeof s.k !== "string") return false;
  if (s.g !== undefined || s.p !== undefined || s.host !== undefined) return false;
  return keysMatch(s.k, adminKeyTag(key));
}

export type AdminLogin = { token: string } | "off" | "wrong" | "slow";

/**
 * Signing in to the game log. Every attempt is charged before the check and a right key gets its
 * charge back, so only wrong keys use up the limit and a burst of parallel guesses can't slip past it.
 */
export async function adminLogin(given: string, ip: string, svc = new Service()): Promise<AdminLogin> {
  const key = adminKey();
  if (!key) return "off";
  const who = ipBucket(ip);
  if (!(await svc.allow("admin", who, PER_IP_HOUR, 3600))) return "slow";
  if (!keysMatch(String(given ?? ""), key)) return "wrong";
  await svc.refund("admin", who);
  return { token: adminToken() };
}

/**
 * The log page's two parts, loaded side by side so a failure in one still shows the other. A part
 * that failed comes back null. The database is shared with other apps, so either key may hold
 * anything.
 */
export async function loadAdmin(svc: Service, store: Store, now = Date.now()): Promise<{ log: GameLogView | null; usage: UsageLog | null }> {
  const [log, usage] = await Promise.allSettled([svc.gameLog(now), readUsage(store, now)]);
  if (log.status === "rejected") console.error("game log read failed", log.reason);
  if (usage.status === "rejected") console.error("usage read failed", usage.reason);
  return {
    log: log.status === "fulfilled" ? log.value : null,
    usage: usage.status === "fulfilled" && !usage.value.unreadable ? usage.value : null,
  };
}
