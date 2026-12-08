import { GameError } from "./engine";
import { ipBucket } from "./http";
import { NO_GAME, Service, SIGNED_OUT_MESSAGE } from "./service";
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

/** Sign-ups one address may send in ten minutes (a whole party shares one Wi-Fi address), and one game may take. */
const SIGNUPS_PER_IP = 80;
const SIGNUPS_PER_GAME = 240;

/**
 * POST /api/register: a guest signing up at a game's door by name. A phone that already holds a
 * live seat in this game gets that seat again, so a second scan or a double tap never makes a
 * second guest.
 */
export async function registerGuest(
  game: string, rawName: string, ip: string, session: { g: string; p: string; s?: number } | null, svc = new Service(),
): Promise<JoinResult> {
  const gid = String(game ?? "").toLowerCase().trim().slice(0, 24);
  if (session && session.g === gid) {
    const me = (await svc.loadState(gid))?.players.find((p) => p.id === session.p);
    if (me && me.status !== "left" && (me.sess ?? 0) === (session.s ?? 0)) return { ok: true, token: sign({ g: gid, p: me.id, s: me.sess ?? 0 }), gid };
  }
  if (!(await svc.allow("signup", ipBucket(ip), SIGNUPS_PER_IP, 600))) return SLOW;
  if (!(await svc.allow(`signup:${gid}`, "all", SIGNUPS_PER_GAME, 600))) return SLOW;
  try {
    const r = await svc.register(gid, rawName);
    return { ok: true, token: sign({ g: r.gid, p: r.pid, s: r.sess }), gid: r.gid };
  } catch (e) {
    if (e instanceof GameError) return { ok: false, status: e.message === NO_GAME ? 404 : 409, error: e.message };
    throw e;
  }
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
