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

const PIN_MAX_FAILURES = 10;
/** Wrong PINs one game will take in ten minutes, from every address together. */
const PIN_PER_GAME = 40;

/** Digits only, so "483 920" and "483-920" both work. */
export const normalizePin = (raw: string) => String(raw ?? "").replace(/\D/g, "").slice(0, 12);

export type PinLogin = { ok: true; gid: string } | "wrong" | "slow";

/**
 * Signing a device in as a game's host with its PIN. Only wrong PINs count against the limits: 10
 * a minute per address, and 40 in ten minutes per game from everyone. Each attempt is charged
 * before the check and refunded when it's right, so a burst of parallel guesses can't all get
 * past a limit that hasn't counted them yet.
 */
export async function pinLogin(game: string, rawPin: string, ip: string, svc = new Service()): Promise<PinLogin> {
  const who = ipBucket(ip);
  const gid = String(game ?? "").toLowerCase().trim().slice(0, 24);
  if (!(await svc.allow("host", who, PIN_MAX_FAILURES, 60))) return "slow";
  if (!(await svc.allow(`pin:${gid}`, "all", PIN_PER_GAME, 600))) return "slow";
  const pin = normalizePin(rawPin);
  if (!gid || !pin || !(await svc.pinMatches(gid, pin))) return "wrong";
  await Promise.all([svc.refund("host", who), svc.refund(`pin:${gid}`, "all")]);
  return { ok: true, gid };
}
