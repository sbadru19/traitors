import {
  applyHost, cleanNames, closeTriviaQuestion, cryptoRng, GameError, makeCode, migrate, newGame, RESERVED_SLUGS, scrubLeft, shownTriviaQuestion,
  signUp, SLUG_RE, slugify, triviaDue, validatePlayer,
  hasSignUps,
} from "./engine";
import { cleanHostName, GAMELOG_KEY, GAMELOG_SHOWN, logField, logRecord, parseRecord, stampRun, type GameLogView } from "./gamelog";
import { getStore, type Store } from "./store";
import { keysMatch } from "./session";
import { emptySubs, type GameState, type HostAction, type PlayerAction, type Settings, type Subs } from "./types";

const K = {
  state: (g: string) => `g:${g}:state`,
  ver: (g: string) => `ver:${g}`,
  /** Traitor chat only. Kept apart so a Faithful phone's version never moves when the Traitors talk. */
  chatver: (g: string) => `chatver:${g}`,
  codes: (g: string) => `g:${g}:codes`,
  seen: (g: string) => `g:${g}:seen`,
  joined: (g: string) => `g:${g}:joined`,
  night: (g: string, r: number) => `g:${g}:night:${r}`,
  offer: (g: string, r: number) => `g:${g}:offer:${r}`,
  vote: (g: string, id: string) => `g:${g}:vote:${id}`,
  fire: (g: string, id: string) => `g:${g}:fire:${id}`,
  chat: (g: string) => `g:${g}:chat`,
  /** One guest's private notepad. Only that guest's own load ever reads it. */
  notes: (g: string, pid: string) => `g:${g}:notes:${pid}`,
  /** Moves when a guest writes to their notepad, so only their phone refetches. */
  notever: (g: string, pid: string) => `notever:${g}:${pid}`,
  /** Host undo snapshots: the GameState JSON before each undoable host action, newest last. */
  history: (g: string) => `g:${g}:history`,
  ghost: (g: string) => `g:${g}:ghost`,
  trivia: (g: string, run: string, qid: string) => `g:${g}:trivia:${run}:${qid}`,
  lock: (g: string) => `lock:${g}`,
  /** When the open trivia question closes itself, in server ms. Absent when no question is open. */
  due: (g: string) => `due:${g}`,
  /** Every guest code in every live game, to the game it belongs to. Codes are unique across games. */
  code: (c: string) => `code:${c}`,
};

/** A game lives a week past its last host action; its codes a little longer, so a lobby set up early still opens. */
export const GAME_TTL_S = 7 * 24 * 3600;
export const LINK_TTL_S = 14 * 24 * 3600;

const parse = <T,>(s: string | null | undefined, d: T): T => {
  if (!s) return d;
  try {
    return JSON.parse(s) as T;
  } catch {
    return d;
  }
};
/** A stored value that is really this game's state, migrated; null for anything else. */
function gameFrom(raw: string | null, slug: string): GameState | null {
  const g = parse<GameState | null>(raw, null);
  if (!g || typeof g !== "object" || g.id !== slug || !g.settings || typeof g.settings !== "object" || !Array.isArray(g.players)) return null;
  try {
    return migrate(g);
  } catch {
    return null;
  }
}
const flags = (h: Record<string, string>) => Object.fromEntries(Object.keys(h).map((k) => [k, true as const]));

/** A player's session no longer matches the game: signed out by the host, or a regenerated code. */
export class SignedOut extends Error {}

/** What a guest sees when the host has signed them out of this game. */
export const SIGNED_OUT_MESSAGE = "You've been signed out of this game";
/** `join` found the code, but its guest was signed out and removed. */
export const LEFT = { left: true } as const;

export const BEHIND = "Your screen was behind. It's refreshed now.";
/** `register` found no game under that slug. */
export const NO_GAME = "There is no game at this address.";
/** How long a sign-up waits its turn behind the rest of the room, and a host tap behind a sign-up. */
const SIGNUP_LOCK_WAIT_MS = 9000;
const HOST_LOCK_WAIT_MS = 1500;
const revOf = (g: GameState) => `${g.id}:${g.rev ?? 0}`;
const NEW_GAME_GRACE_MS = 15_000;
const HISTORY_MAX = 20;
const NOTES_MAX = 200;
/** Host-screen resets one game may make in an hour. Each one is a new run in the permanent log. */
const RESETS_PER_HOUR = 20;
export const TOO_MANY_RESETS = "That's a lot of new games for one hour. Try again later.";
const DAY_MS = 24 * 3600 * 1000;
/** Host actions that never go on the undo history: too noisy, or not safe to reverse. */
const NOT_UNDOABLE = new Set<HostAction["type"]>([
  "timer.toggle", "timer.set", "undo", "game.rematch", "player.signOut", "player.restore", "player.regenerateCode", "pin.set", "game.new", "game.end",
]);

export interface NewGame {
  /** The game's name in its URL. Cleaned with `slugify`; must be free. */
  slug: string;
  /** Who is hosting, for the site's game log. Cleaned; must not be empty. */
  hostName: string;
  names: string[];
  settings?: Partial<Settings>;
}

export class Service {
  constructor(private s: Store = getStore()) {}

  async version(gid: string) {
    return Number((await this.s.get(K.ver(gid))) ?? 0);
  }
  /**
   * The game version, the Traitor chat version, this guest's notepad version, and when the open
   * trivia question closes (0 for none), in one round trip.
   */
  async versions(gid: string, pid = ""): Promise<[number, number, number, number]> {
    const [v, c, n, d] = await this.s.mget([K.ver(gid), K.chatver(gid), K.notever(gid, pid), K.due(gid)]);
    return [Number(v ?? 0), Number(c ?? 0), Number(n ?? 0), Number(d ?? 0)];
  }
  /** The game version and the trivia close time, for the host and TV polls. */
  async screenVersions(gid: string): Promise<[number, number]> {
    const [v, d] = await this.s.mget([K.ver(gid), K.due(gid)]);
    return [Number(v ?? 0), Number(d ?? 0)];
  }
  private bump(gid: string) {
    return this.s.incr(K.ver(gid));
  }
  async loadState(gid: string): Promise<GameState | null> {
    const g = parse<GameState | null>(await this.s.get(K.state(gid)), null);
    return g && migrate(g);
  }
  /** True while a game lives under this slug. */
  async exists(gid: string) {
    return (await this.s.get(K.state(gid))) !== null;
  }

  /** True when `pin` is this game's host PIN. A missing game matches nothing. */
  async pinMatches(gid: string, pin: string) {
    const g = await this.loadState(gid);
    return !!g && keysMatch(pin, g.hostPin);
  }

  /** `forPid` adds that guest's own notepad; host, TV and action loads never pass it. */
  async loadSubs(g: GameState, forPid?: string): Promise<Subs> {
    const id = g.id;
    const subs = emptySubs();
    const play = g.phase === "play";
    const q = shownTriviaQuestion(g);
    const [seen, joined, night, offer, votes, fire, chat, ghost, trivia, notes] = await Promise.all([
      this.s.hgetall(K.seen(id)),
      this.s.hgetall(K.joined(id)),
      play && g.step === "night" ? this.s.hgetall(K.night(id, g.round)) : Promise.resolve({} as Record<string, string>),
      play && g.step === "night" ? this.s.get(K.offer(id, g.round)) : Promise.resolve(null),
      play && g.step === "roundtable" ? this.s.hgetall(K.vote(id, g.rt.voteId)) : Promise.resolve({} as Record<string, string>),
      play && g.step === "fire" ? this.s.hgetall(K.fire(id, g.fireId)) : Promise.resolve({} as Record<string, string>),
      play || g.phase === "over" ? this.s.lrange(K.chat(id)) : Promise.resolve([] as string[]),
      play || g.phase === "over" ? this.s.hgetall(K.ghost(id)) : Promise.resolve({} as Record<string, string>),
      q ? this.s.hgetall(K.trivia(id, g.trivia!.runId, q.id)) : Promise.resolve({} as Record<string, string>),
      forPid && play ? this.s.lrange(K.notes(id, forPid)) : Promise.resolve([] as string[]),
    ]);
    subs.seen = flags(seen);
    subs.joined = flags(joined);
    subs.night = Object.fromEntries(Object.entries(night).map(([k, v]) => [k, parse(v, { mode: "suspect", picks: [], note: "" })]));
    subs.offerResp = parse(offer, null);
    subs.votes = votes;
    subs.fire = fire as Subs["fire"];
    subs.chat = chat.map((m) => parse(m, { from: "", text: "", ts: 0 })).filter((m) => m.from);
    if (forPid) subs.notes[forPid] = notes.map((m) => parse(m, { from: "", text: "", ts: 0 })).filter((m) => m.from);
    subs.ghost = Object.fromEntries(Object.entries(ghost).map(([k, v]) => [k, parse<string[]>(v, [])]));
    if (q) subs.trivia[q.id] = Object.fromEntries(Object.entries(trivia).map(([k, v]) => [k, parse(v, { choice: -1, ms: 0 })]));
    return subs;
  }

  /**
   * The version is read first, so a write that lands mid-load leaves the caller holding an older
   * number and its next poll fetches again. Pass `v` when the caller has already read it.
   */
  async load(gid: string, v?: number, forPid?: string) {
    const ver = v ?? (await this.version(gid));
    const state = await this.loadState(gid);
    if (!state) return null;
    return { state, subs: await this.loadSubs(state, forPid), v: ver };
  }

  /**
   * One writer per game at a time. `waitMs` keeps trying for that long before giving up: a room
   * signing up at the door all at once queues here instead of being told to try again.
   */
  private async withLock<T>(gid: string, fn: () => Promise<T>, waitMs = 0): Promise<T> {
    const deadline = Date.now() + waitMs;
    // The lock carries its holder's token: a request that outlives the lock's eight seconds must not
    // release the one a later request took.
    const token = globalThis.crypto.randomUUID();
    while (!(await this.s.setNx(K.lock(gid), token, 8000))) {
      if (Date.now() >= deadline) throw new GameError("Another update is in progress. Try again.");
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
    }
    try {
      return await fn();
    } finally {
      if ((await this.s.get(K.lock(gid))) === token) await this.s.del(K.lock(gid));
    }
  }

  /** The keys a game lives in day to day. Each host action pushes their expiry out another week. */
  private coreKeys(g: GameState) {
    const id = g.id;
    return [K.state(id), K.ver(id), K.chatver(id), K.codes(id), K.seen(id), K.joined(id), K.chat(id), K.ghost(id), K.history(id)];
  }
  /**
   * Every host action ends here. The game-log write goes out alongside the expiry pushes, so it
   * rides the same pipelined round trip and never holds the lock any longer.
   */
  private async touch(g: GameState, now: number) {
    await Promise.all([...this.coreKeys(g).map((k) => this.s.expire(k, GAME_TTL_S)), this.writeLog(g, now)]);
  }

  /** Upserts this run's game-log record. A failure here is logged and swallowed: it must never fail a game action. */
  private async writeLog(g: GameState, now: number, closedAt: number | null = null) {
    try {
      await this.s.hset(GAMELOG_KEY, logField(g), JSON.stringify(logRecord(g, now, closedAt)));
    } catch (e) {
      console.error("game log write failed", e);
    }
  }

  /**
   * Every code in the game, players and removed guests alike, points at this game in the global
   * index. Codes that left the game are dropped from it. Called whenever codes may have changed.
   */
  private async indexCodes(g: GameState) {
    const before = Object.keys(await this.s.hgetall(K.codes(g.id)));
    const now = new Set([...g.players.map((p) => p.code), ...(g.removed ?? []).map((p) => p.code)]);
    await this.s.del(K.codes(g.id));
    await Promise.all([
      ...before.filter((c) => !now.has(c)).map((c) => this.s.del(K.code(c))),
      ...g.players.map((p) => this.s.hset(K.codes(g.id), p.code, p.id)),
      ...[...now].map(async (c) => {
        await this.s.set(K.code(c), g.id);
        await this.s.expire(K.code(c), LINK_TTL_S);
      }),
    ]);
  }

  /** A code another live game already uses gets replaced, so every code in the index names one game. */
  private async claimCodes(g: GameState, rng: () => number) {
    const all = [...g.players, ...(g.removed ?? [])];
    if (!all.length) return;
    const owners = await this.s.mget(all.map((p) => K.code(p.code)));
    const taken = new Set(all.map((p) => p.code));
    all.forEach((p, i) => {
      if (owners[i] && owners[i] !== g.id) p.code = makeCode(rng, taken);
    });
  }

  private async saveState(g: GameState, codesChanged = false) {
    await this.s.set(K.state(g.id), JSON.stringify(g));
    const due = triviaDue(g);
    if (due !== null) await this.s.set(K.due(g.id), String(due));
    else await this.s.del(K.due(g.id));
    if (g.phase === "lobby" || codesChanged) await this.indexCodes(g);
  }

  /** The slug a host asked for, cleaned, or the reason it can't be a game. */
  static checkSlug(raw: string): string {
    const slug = slugify(raw);
    if (!SLUG_RE.test(slug)) throw new GameError("Name the game with 3 to 24 letters or numbers, like \"sameer\" or \"game-night\".");
    if (RESERVED_SLUGS.has(slug)) throw new GameError("That name is taken. Try another.");
    return slug;
  }

  /**
   * A new game under a free slug, with its host PIN. A repeat within 15 s with the same names and
   * slug (a double tap) returns the lobby just created instead of failing as taken.
   */
  async createGame(input: NewGame, rng = cryptoRng, now = Date.now()) {
    const gid = Service.checkSlug(input.slug);
    return this.withLock(gid, async () => {
      const prev = await this.loadState(gid);
      const clean = cleanNames(input.names);
      if (prev) {
        if (
          prev.phase === "lobby" && prev.createdAt !== undefined && now - prev.createdAt < NEW_GAME_GRACE_MS &&
          prev.players.length === clean.length && prev.players.every((p, i) => p.name === clean[i])
        )
          return prev;
        throw new GameError(`"${gid}" is taken by a game that's still running. Try another name.`);
      }
      const hostName = cleanHostName(input.hostName ?? "");
      if (!hostName) throw new GameError("Add your name, so we know who's hosting.");
      const g = newGame(gid, input.names, rng, input.settings ?? {});
      g.createdAt = now;
      g.hostName = hostName;
      stampRun(g, now);
      await this.claimCodes(g, rng);
      await this.saveState(g);
      await this.bump(gid);
      await this.touch(g, now);
      return g;
    });
  }

  /**
   * Start over: the same slug, PIN, and settings, new codes for `names`, nothing else kept.
   * Phones on the old codes are signed out. Runs under the game's lock.
   */
  async resetGame(gid: string, names: string[], rng = cryptoRng, now = Date.now(), expectV?: string) {
    return this.withLock(gid, async () => {
      const prev = await this.loadState(gid);
      if (!prev) throw new GameError("This game has ended. Create a new one.");
      if (expectV !== undefined && expectV !== revOf(prev)) throw new GameError(BEHIND);
      if (!(await this.allow(`reset:${gid}`, "all", RESETS_PER_HOUR, 3600))) throw new GameError(TOO_MANY_RESETS);
      await this.clearAll(prev);
      const g = newGame(gid, names, rng, prev.settings);
      g.hostPin = prev.hostPin;
      g.settings = { ...prev.settings };
      g.createdAt = now;
      if (prev.hostName !== undefined) g.hostName = prev.hostName;
      g.rev = (prev.rev ?? 0) + 1;
      stampRun(g, now);
      await this.claimCodes(g, rng);
      await this.saveState(g);
      await this.bump(gid);
      // A new createdAt makes this a new run in the log; the one before it was closed by its host.
      await Promise.all([this.touch(g, now), this.writeLog(prev, now, now)]);
      return g;
    });
  }

  /** Closes a game for good: every key for it goes, its codes and PIN stop working, and its slug is free. */
  async deleteGame(gid: string) {
    return this.withLock(gid, async () => {
      const prev = await this.loadState(gid);
      if (!prev) return false;
      await this.clearAll(prev);
      const codes = [...prev.players, ...(prev.removed ?? [])].map((p) => K.code(p.code));
      const now = Date.now();
      await Promise.all([
        ...this.coreKeys(prev).map((k) => this.s.del(k)),
        ...codes.map((k) => this.s.del(k)),
        this.s.del(K.due(gid)),
        this.writeLog(prev, now, now),
      ]);
      // Phones still polling see the version move, load, find no game, and sign out.
      await this.bump(gid);
      await this.s.expire(K.ver(gid), 3600);
      return true;
    });
  }

  /** Everything a game wrote beyond its state, codes, and keys. */
  private async clearAll(prev: GameState) {
    const id = prev.id;
    const keys = [K.seen(id), K.joined(id), K.chat(id), K.ghost(id)];
    for (let r = 0; r <= prev.round + 1; r++) keys.push(K.night(id, r), K.offer(id, r));
    keys.push(K.vote(id, prev.rt.voteId), K.fire(id, prev.fireId));
    await Promise.all(keys.map((k) => this.s.del(k)));
    await this.clearPrivate(prev);
  }

  /** A second game reuses the game id so every phone stays signed in; clear what the first one left behind. */
  private async clearForRematch(prev: GameState) {
    const id = prev.id;
    const keys = [K.seen(id), K.chat(id), K.ghost(id)];
    for (let r = 0; r <= prev.round + 1; r++) keys.push(K.night(id, r), K.offer(id, r));
    await Promise.all(keys.map((k) => this.s.del(k)));
    await this.clearPrivate(prev);
  }

  /** Notepads and the undo history never outlive their game. */
  private async clearPrivate(prev: GameState) {
    const keys = [K.history(prev.id), ...prev.players.map((p) => K.notes(prev.id, p.id))];
    await Promise.all(keys.map((k) => this.s.del(k)));
  }

  /** `expectV` is the host view's `rev` the tapping screen showed; a mismatch means it was stale. */
  async hostAction(gid: string, action: HostAction, rng = cryptoRng, now = Date.now(), expectV?: string) {
    return this.withLock(gid, () => this.hostActionLocked(gid, action, rng, now, expectV), HOST_LOCK_WAIT_MS);
  }

  private async hostActionLocked(gid: string, action: HostAction, rng: () => number, now: number, expectV?: string) {
    const loaded = await this.loadState(gid);
    if (!loaded) throw new GameError("This game has ended. Create a new one.");
    if (expectV !== undefined && expectV !== revOf(loaded)) throw new GameError(BEHIND);
    if (action.type === "undo") return this.undo(loaded, now);
    const subs = await this.loadSubs(loaded);
    // A trivia question past its time closes before the host's action lands, as it would on any poll.
    const state = this.closeIfDue(loaded, subs, now) ?? loaded;
    const out = applyHost(state, subs, action, rng, now);
    if (action.type === "game.rematch") await this.clearForRematch(state);
    // While guests sign themselves in, the list belongs to the room: a change to it is never undone,
    // so it never goes on the history, and Undo reaches past it to the last change of rules.
    const listChange = action.type.startsWith("roster.") && state.phase === "lobby" && hasSignUps(state);
    if (!NOT_UNDOABLE.has(action.type) && !listChange) {
      await this.s.rpush(K.history(gid), JSON.stringify(state));
      await this.s.ltrim(K.history(gid), -HISTORY_MAX, -1);
      out.state.undo = { depth: Math.min((state.undo?.depth ?? 0) + 1, HISTORY_MAX), last: action.type };
    }
    const codesChanged = action.type === "player.regenerateCode" || action.type === "player.restore";
    if (codesChanged) await this.claimCodes(out.state, rng);
    stampRun(out.state, now);
    await this.saveState(out.state, codesChanged);
    await this.bump(gid);
    await this.touch(out.state, now);
    return out;
  }

  /**
   * A guest signing up at the door: a new player on the lobby's list, marked joined. The state is
   * written without the full code re-index a host action does, so forty sign-ups stay quick.
   */
  async register(gid: string, name: string, rng = cryptoRng): Promise<{ gid: string; pid: string; sess: number }> {
    return this.withLock(gid, async () => {
      const g = await this.loadState(gid);
      if (!g) throw new GameError(NO_GAME);
      const p = signUp(g, name, rng);
      const now = Date.now();
      stampRun(g, now);
      // Codes are unique across every live game, not just this one.
      const taken = new Set([...g.players, ...(g.removed ?? [])].map((x) => x.code));
      for (let i = 0; i < 20 && (await this.s.get(K.code(p.code))); i++) p.code = makeCode(rng, taken);
      // Joined first: a TV poll between the two writes must never find this guest listed but not in,
      // which would put their code on the screen.
      await this.s.hset(K.joined(gid), p.id, "1");
      await Promise.all([
        this.s.set(K.state(gid), JSON.stringify(g)),
        this.s.hset(K.codes(gid), p.code, p.id),
        this.s.set(K.code(p.code), gid).then(() => this.s.expire(K.code(p.code), LINK_TTL_S)),
      ]);
      await this.bump(gid);
      await this.touch(g, now);
      return { gid, pid: p.id, sess: p.sess ?? 0 };
    }, SIGNUP_LOCK_WAIT_MS);
  }

  /** The state with its trivia question closed and scored, if its time is up; otherwise null. */
  private closeIfDue(g: GameState, subs: Subs, now: number): GameState | null {
    const due = triviaDue(g);
    if (due === null || now <= due) return null;
    const next = structuredClone(g);
    closeTriviaQuestion(next, subs);
    next.rev = (next.rev ?? 0) + 1;
    return next;
  }

  /**
   * Closes the open trivia question once its time is up. Any poll or action may call it; the
   * first one to get the lock does the work, and the rest find nothing to do.
   * Returns true when it closed a question.
   */
  async settleTrivia(gid: string, now = Date.now()): Promise<boolean> {
    try {
      return await this.withLock(gid, async () => {
        const state = await this.loadState(gid);
        if (!state) return false;
        const subs = await this.loadSubs(state);
        const closed = this.closeIfDue(state, subs, now);
        if (!closed) return false;
        await this.saveState(closed);
        await this.bump(gid);
        return true;
      });
    } catch (e) {
      // Someone else holds the lock: their update, or their own close, is in flight.
      if (e instanceof GameError) return false;
      throw e;
    }
  }

  /**
   * Puts back the state from before the last undoable host action. Codes and sessions stay as they
   * are now: a code the host replaced, or a phone the host signed out, must not come back.
   */
  private async undo(cur: GameState, now: number) {
    const raw = parse<GameState | null>(await this.s.rpop(K.history(cur.id)), null);
    if (!raw) throw new GameError("Nothing to undo.");
    const prev = migrate(raw);
    prev.hostPin = cur.hostPin;
    // The log's milestones are history: undoing back to the lobby doesn't unstart the game.
    prev.hostName = cur.hostName ?? prev.hostName;
    prev.startedAt = cur.startedAt ?? prev.startedAt;
    prev.finishedAt = cur.finishedAt ?? prev.finishedAt;
    prev.peakPlayers = Math.max(prev.peakPlayers ?? 0, cur.peakPlayers ?? 0, cur.players.length);
    // A guest the host signed out stays out: off the lobby list, or gone from the game.
    const removed = cur.removed ?? [];
    prev.players = prev.players.filter((p) => !removed.some((r) => r.id === p.id));
    prev.removed = removed;
    // While guests sign themselves in, Undo puts back the rules and leaves the list alone: whoever
    // signed up, was renamed, or was signed out since the snapshot stays exactly as they are.
    if (prev.phase === "lobby" && cur.phase === "lobby" && hasSignUps(cur)) prev.players = structuredClone(cur.players);
    for (const p of prev.players) {
      const now = cur.players.find((x) => x.id === p.id);
      if (now) {
        p.code = now.code;
        p.sess = now.sess;
        if (now.status === "left") scrubLeft(prev, p.id);
      }
    }
    prev.rev = (cur.rev ?? 0) + 1;
    const depth = Math.max(0, (cur.undo?.depth ?? 0) - 1);
    prev.undo = depth > 0 ? { depth, last: prev.undo?.last ?? null } : undefined;
    stampRun(prev, now);
    await this.saveState(prev, true);
    await this.bump(cur.id);
    await this.touch(prev, now);
    return { state: prev, narration: "Undone." as string | undefined };
  }

  /** A code's guest in whichever game it belongs to, `LEFT` when the host signed that guest out, or null for no match. */
  async join(code: string): Promise<{ gid: string; pid: string; sess: number } | typeof LEFT | null> {
    const gid = await this.s.get(K.code(code));
    if (!gid) return null;
    const pid = (await this.s.hgetall(K.codes(gid)))[code];
    const state = await this.loadState(gid);
    if (!state) return null;
    if (!pid) return state.removed?.some((r) => r.code === code) ? LEFT : null;
    const p = state.players.find((x) => x.id === pid);
    if (!p || p.code !== code) return null;
    if (p.status === "left") return LEFT;
    await this.s.hset(K.joined(gid), pid, "1");
    await this.bump(gid);
    return { gid, pid, sess: p.sess ?? 0 };
  }

  /** `sess` is the counter from the player's cookie; omit it only in tests and trusted callers. */
  async playerAction(gid: string, pid: string, action: PlayerAction, now = Date.now(), sess?: number) {
    let state = await this.loadState(gid);
    if (!state) throw new GameError("This game has ended. Ask the host for a new code.");
    const due = triviaDue(state);
    if (due !== null && now > due && (await this.settleTrivia(gid, now))) state = (await this.loadState(gid))!;
    if (sess !== undefined) {
      const me = state.players.find((p) => p.id === pid);
      if (!me || me.status === "left" || (me.sess ?? 0) !== sess) throw new SignedOut();
    }
    const subs = await this.loadSubs(state);
    const w = validatePlayer(state, subs, pid, action, now);
    // Everything a guest writes expires with the game.
    const put = async (key: string, write: () => Promise<unknown>) => {
      await write();
      await this.s.expire(key, GAME_TTL_S);
    };
    switch (w.kind) {
      case "seen":
        await this.s.hset(K.seen(gid), pid, "1");
        break;
      case "night":
        await put(K.night(gid, state.round), () => this.s.hset(K.night(gid, state.round), pid, JSON.stringify(w.sub)));
        break;
      case "offer":
        await put(K.offer(gid, state.round), () => this.s.set(K.offer(gid, state.round), JSON.stringify({ target: pid, accepted: w.accepted })));
        break;
      case "vote":
        await put(K.vote(gid, state.rt.voteId), () => this.s.hset(K.vote(gid, state.rt.voteId), pid, w.target));
        break;
      case "fire":
        await put(K.fire(gid, state.fireId), () => this.s.hset(K.fire(gid, state.fireId), pid, w.choice));
        break;
      case "chat": {
        if ((await this.s.lrange(K.chat(gid))).length >= 500) throw new GameError("Your notes are full.");
        await this.s.rpush(K.chat(gid), JSON.stringify(w.msg));
        await this.s.incr(K.chatver(gid));
        return;
      }
      case "note":
        await put(K.notes(gid, pid), () => this.s.rpush(K.notes(gid, pid), JSON.stringify(w.msg)));
        await this.s.ltrim(K.notes(gid, pid), -NOTES_MAX, -1);
        await this.s.incr(K.notever(gid, pid));
        await this.s.expire(K.notever(gid, pid), GAME_TTL_S);
        return;
      case "ghost":
        await this.s.hset(K.ghost(gid), pid, JSON.stringify(w.picks));
        break;
      case "trivia": {
        // First answer wins, even if two taps race past validation.
        const key = K.trivia(gid, state.trivia!.runId, w.qid);
        if (!(await this.s.hsetNx(key, pid, JSON.stringify(w.answer)))) throw new GameError("You've already answered this one.");
        await this.s.expire(key, GAME_TTL_S);
        break;
      }
    }
    await this.bump(gid);
  }

  /**
   * Puts games that were running before the log existed into it. Reads only `g:<slug>:state` keys
   * and writes only absent log fields, so it is safe to run again. The database is shared with
   * other apps: a value that doesn't parse, doesn't load as a game, or names a different game than
   * its key is skipped.
   */
  async catchUpLog(now = Date.now()): Promise<{ added: number }> {
    const keys = (await this.s.scan(K.state("*"))).filter((k) => {
      const m = /^g:([^:]+):state$/.exec(k);
      return !!m && SLUG_RE.test(m[1]);
    });
    let added = 0;
    for (let i = 0; i < keys.length; i += 100) {
      const chunk = keys.slice(i, i + 100);
      const values = await this.s.mget(chunk);
      for (const [j, raw] of values.entries()) {
        const g = gameFrom(raw, chunk[j].slice(2, -":state".length));
        if (!g) continue;
        try {
          // The catch-up can't know when the host last acted; their next action fills it in.
          if (await this.s.hsetNx(GAMELOG_KEY, logField(g), JSON.stringify(logRecord(g, null)))) added++;
        } catch (e) {
          console.error("game log catch-up write failed", e);
        }
      }
    }
    return { added };
  }

  /**
   * The latest logged runs, newest first, each marked Live, Ended, or Expired, with a summary
   * counted over every run. Liveness is one read, for the rows shown only.
   */
  async gameLog(now = Date.now()): Promise<GameLogView> {
    const all = Object.values(await this.s.hgetall(GAMELOG_KEY))
      .map(parseRecord)
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => b.createdAt - a.createdAt || (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0));
    const recent = all.filter((r) => r.createdAt && now - r.createdAt <= 30 * DAY_MS).length;
    const hosts = new Set(all.map((r) => r.host.trim().toLowerCase()).filter(Boolean)).size;
    const shown = all.slice(0, GAMELOG_SHOWN);
    if (!shown.length) return { rows: [], total: 0, recent, hosts };
    const states = await this.s.mget(shown.map((r) => K.state(r.slug)));
    const rows = shown.map((r, i) => {
      const live = parse<{ id?: unknown; createdAt?: unknown } | null>(states[i], null);
      const isLive = !!live && live.id === r.slug && (typeof live.createdAt === "number" ? live.createdAt : 0) === r.createdAt;
      return { ...r, status: isLive ? ("Live" as const) : r.closedAt ? ("Ended" as const) : ("Expired" as const) };
    });
    return { rows, total: all.length, recent, hosts };
  }

  /** Fixed-window limiter. Returns false once `max` hits land within `windowS`. */
  async allow(bucket: string, who: string, max: number, windowS: number) {
    const key = `rl:${bucket}:${who}`;
    const n = await this.s.incr(key);
    if (n === 1) await this.s.expire(key, windowS);
    return n <= max;
  }

  /** Gives back one hit charged by `allow`, for a request that turned out legitimate. */
  async refund(bucket: string, who: string) {
    const key = `rl:${bucket}:${who}`;
    if ((await this.s.decr(key)) <= 0) await this.s.del(key);
  }

  /** True once `max` hits have been charged to this bucket in the current window. Charges nothing. */
  async blocked(bucket: string, who: string, max: number) {
    return Number((await this.s.get(`rl:${bucket}:${who}`)) ?? 0) >= max;
  }
}
