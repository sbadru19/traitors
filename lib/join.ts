import { ipBucket } from "./http";
import { Service, SIGNED_OUT_MESSAGE } from "./service";
import { sign } from "./session";

/** Upper-case and strip anything that can't be in a code, so "k7q-mx " still works. */
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);

export type JoinResult = { ok: true; token: string; gid: string } | { ok: false; status: number; error: string };

const PER_IP = 40;
const ROOM_WIDE = 300;
const SLOW = { ok: false as const, status: 429, error: "Too many tries. Wait a minute and try again." };

/**
 * Shared by POST /api/join and GET /j/[code]: rate-limit, look up the code, mint the player session.
 * Every attempt is charged before the lookup, so a burst of parallel guesses can't all slip past a
 * check that hasn't counted them yet. A right code gets its charge back: everyone at the party
 * shares one Wi-Fi address, so only wrong codes may use up the limit.
 */
export async function joinWithCode(raw: string, ip: string, svc = new Service()): Promise<JoinResult> {
  const who = ipBucket(ip);
  if (!(await svc.allow("join", who, PER_IP, 60))) return SLOW;
  if (!(await svc.allow("join", "all", ROOM_WIDE, 60))) return SLOW;
  const clean = normalizeCode(raw);
  const hit = clean ? await svc.join(clean) : null;
  if (!hit) return { ok: false, status: 404, error: "That code doesn't match anyone in a game right now." };
  await Promise.all([svc.refund("join", who), svc.refund("join", "all")]);
  if ("left" in hit) return { ok: false, status: 403, error: `${SIGNED_OUT_MESSAGE}.` };
  return { ok: true, token: sign({ g: hit.gid, p: hit.pid, s: hit.sess }), gid: hit.gid };
}

const KEY_MAX_FAILURES = 10;

/** The key out of whatever the host pasted: the key itself, or the whole host or TV link. */
export function normalizeKey(raw: string): { key: string; role: "host" | "tv" | null } {
  const s = String(raw ?? "").trim();
  const m = s.match(/\/(h|t)\/([a-z0-9]{10,40})/i);
  if (m) return { key: m[2].toLowerCase(), role: m[1].toLowerCase() === "h" ? "host" : "tv" };
  return { key: s.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40), role: null };
}

export type KeyLogin = { ok: true; gid: string; role: "host" | "tv" } | "wrong" | "slow";

/**
 * Signing a device in with a host or TV key. Only wrong keys count against the limit, 10 a minute
 * per address. Each attempt is charged before the check and refunded when it's right, so a burst
 * of parallel guesses can't all get past a limit that hasn't counted them yet.
 */
export async function keyLogin(raw: string, ip: string, svc = new Service()): Promise<KeyLogin> {
  const who = ipBucket(ip);
  if (!(await svc.allow("host", who, KEY_MAX_FAILURES, 60))) return "slow";
  const { key, role } = normalizeKey(raw);
  if (!key) return "wrong";
  const asHost = role !== "tv" ? await svc.gameForHostKey(key) : null;
  const asTv = !asHost && role !== "host" ? await svc.gameForTvKey(key) : null;
  if (!asHost && !asTv) return "wrong";
  await svc.refund("host", who);
  return asHost ? { ok: true, gid: asHost, role: "host" } : { ok: true, gid: asTv!, role: "tv" };
}
