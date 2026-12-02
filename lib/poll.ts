import { SIGNED_OUT_MESSAGE, type Service } from "./service";
import { chatTag, noteTag } from "./session";
import { hostView, playerView, tvView } from "./views";

/** A route's answer before it becomes a Response, so the polling rules can be tested without Next. */
export interface PollResult {
  status: number;
  body: Record<string, unknown> & { now: number };
}

const ok = (body: Record<string, unknown>, now: number): PollResult => ({ status: 200, body: { ...body, now } });
/** `removed`: the host signed this guest out of the game, so the phone says so. Otherwise it just asks for a code. */
const signedOut = (now: number, removed = false): PollResult => ({
  status: 401,
  body: removed ? { error: "signed-out", message: SIGNED_OUT_MESSAGE, now } : { error: "signed-out", now },
});

/**
 * GET /api/me. An up-to-date phone costs one Redis read: the game and chat versions together.
 * The same read carries the open trivia question's close time; a poll after it closes the question.
 * Everything else (does this game still exist, is this cookie still valid) is checked only on a
 * full load. Host actions that sign a phone out, and a new game, move the version, so a stale
 * phone always reaches the full load on its next poll.
 *
 * A phone with a Notes panel gets `${v}.${tag}`. For a Traitor the tag stands for the chat counter,
 * so the Traitors' chat refreshes them; for anyone else it stands for their own notepad counter,
 * which nobody else moves. The two tags look alike, so the version never says which a phone holds.
 * Phones without a panel (lobby, ghosts) get `${v}`.
 */
export async function pollMe(svc: Service, s: { g: string; p: string; s?: number }, known: string, now = Date.now()): Promise<PollResult> {
  let [v, cv, nv, due] = await svc.versions(s.g, s.p);
  // The open trivia question has run out: close it here, so this phone sees the results now.
  if (due && now > due && (await svc.settleTrivia(s.g, now))) [v, cv, nv] = await svc.versions(s.g, s.p);
  const ctag = chatTag(s.g, s.p, cv);
  const ntag = noteTag(s.g, s.p, nv);
  if (known === `${v}` || known === `${v}.${ctag}` || known === `${v}.${ntag}`) return ok({ v: known, same: true }, now);
  const data = await svc.load(s.g, v, s.p);
  const me = data?.state.players.find((p) => p.id === s.p);
  const removed = me?.status === "left" || (!me && !!data?.state.removed?.some((r) => r.id === s.p));
  if (!data || !me || removed || (me.sess ?? 0) !== (s.s ?? 0)) return signedOut(now, removed);
  const view = playerView(data.state, data.subs, s.p);
  const tag = view.me.effectiveTraitor ? ctag : ntag;
  return ok({ v: view.notes ? `${v}.${tag}` : `${v}`, view }, now);
}

/**
 * GET /api/host/state (the host's own game) and /api/tv/state?g= (any game: the TV view holds
 * nothing secret). The version is read before the load and returned as read. `none` means the
 * game is gone: it expired, or the host closed it.
 */
export async function pollScreen(svc: Service, gid: string, kind: "host" | "tv", known: string, now = Date.now()): Promise<PollResult> {
  let [v, due] = await svc.screenVersions(gid);
  if (due && now > due && (await svc.settleTrivia(gid, now))) [v] = await svc.screenVersions(gid);
  if (known === `${gid}:${v}`) return ok({ v: known, same: true }, now);
  const data = await svc.load(gid, v);
  if (!data) return ok({ v: 0, none: true }, now);
  const view = kind === "host" ? hostView(data.state, data.subs) : tvView(data.state, data.subs);
  return ok({ v: `${gid}:${v}`, view }, now);
}
