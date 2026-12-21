import { CHARADES_SECONDS } from "./charades";
import { DEFAULT_MISSIONS, DEFAULT_SETTINGS, DEFAULT_SIDE_MISSIONS, DEFAULT_TITLE, LINES, missionById, sideMissionDef, type SideMission, SIGNUP_NAME_MAX } from "./content";
import { cap, isRelay, missionsFor, relayFor, sideMissionFor, sideMissionsFor } from "./packs";
import { drawTrivia, TRIVIA_GRACE_MS, TRIVIA_SECONDS, triviaScore } from "./trivia";
import { TRIVIA_CATEGORIES } from "./trivia-bank";
import {
  teamNamesFor,
  type CharadesState, type ChatMsg, type GameState, type HostAction, type NightResult, type NightSub, type Player, type PlayerAction, type RoundTable,
  type Settings, type SideState, type Subs, type TriviaAnswer, type TuneState,
} from "./types";

export class GameError extends Error {}
const fail = (m: string): never => {
  throw new GameError(m);
};

export type Rng = () => number;

/** The default RNG for everything a guest could try to predict: codes, ids, deals, lots. */
export const cryptoRng: Rng = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 5;

export function makeCode(rng: Rng = cryptoRng, taken: Set<string> = new Set()): string {
  for (;;) {
    let c = "";
    for (let i = 0; i < CODE_LENGTH; i++) c += CODE_ALPHABET[Math.floor(rng() * CODE_ALPHABET.length)];
    if (!taken.has(c)) {
      taken.add(c);
      return c;
    }
  }
}
export const newId = (rng: Rng) =>
  Array.from({ length: 10 }, () => "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(rng() * 32)]).join("");
/** The host PIN: six digits, typed on the host door. Wrong guesses are rate-limited per address and per game. */
export const newPin = (rng: Rng) => Array.from({ length: 6 }, () => String(Math.floor(rng() * 10))).join("");
/** "483 920": the PIN as it is shown and read aloud. */
export const formatPin = (pin: string) => `${pin.slice(0, 3)} ${pin.slice(3)}`;

/** A game's slug: its URL and its storage prefix. Lower-case letters, digits, and hyphens, 3 to 24 long. */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/;
export function slugify(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");
}
/** Slugs that are routes of the app itself, so a game can never shadow one. */
export const RESERVED_SLUGS = new Set(["api", "new", "play", "host", "tv", "j", "h", "t", "about", "help", "how-to-host", "guide", "admin", "login", "_next", "favicon.ico"]);

export function shuffle<T>(a: T[], rng: Rng): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

export const alive = (g: GameState) => g.players.filter((p) => p.status === "alive");
export const aliveTraitors = (g: GameState) => alive(g).filter((p) => p.role === "traitor");
export const aliveFaithful = (g: GameState) => alive(g).filter((p) => p.role !== "traitor");
export const find = (g: GameState, id: string) => g.players.find((p) => p.id === id);
const nm = (g: GameState, id: string) => find(g, id)?.name ?? "Someone";
export function listNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

/** A new Round Table: one vote that fills `slots` seats. */
function freshRt(rng: Rng, slots: number): RoundTable {
  return {
    voteId: newId(rng), stage: "discuss", tie: [], tieRounds: 0, order: [], shown: 0,
    banishedId: null, banishedIds: [], slots, pending: [], count: 0,
  };
}

/** How many leave at one Round Table: the setting, or one inside the Fire of Truth loop. */
const tableSlots = (g: GameState) => (g.inFireLoop ? 1 : g.settings.banishments);

/** Breakfast reveals the host makes: one per victim, or one for a night nobody died. */
export const breakfastSteps = (n: NightResult | null) => Math.max(n?.murdered.length ?? 0, 1);

/**
 * Brings a stored game up to the current shape. Games saved before these fields existed (or with
 * a stored `pot` key) load without crashing; unknown keys are dropped or ignored.
 */
export function migrate(g: GameState): GameState {
  delete (g as GameState & { pot?: unknown }).pot;
  // A game saved before `rounds` existed also saved the old Fire threshold (11). Rounds were
  // introduced together with the new threshold, so bring both forward.
  const fromBeforeRounds = g.settings.rounds === undefined;
  // Games saved with a numbered game pack carry its missions and side missions by name instead.
  const packed = g.settings as Settings & { pack?: number };
  if (!Array.isArray(packed.missions)) {
    const two = packed.pack === 2;
    packed.missions = two ? ["trivia", "headsup", "tune"] : [...DEFAULT_MISSIONS];
    packed.sideMissions = two ? ["highfive", "errand"] : [...DEFAULT_SIDE_MISSIONS];
  }
  delete packed.pack;
  g.settings = { ...DEFAULT_SETTINGS, ...g.settings };
  if (fromBeforeRounds) g.settings.endgameAt = DEFAULT_SETTINGS.endgameAt;
  if (g.trivia) g.trivia.questions ??= [];
  g.hostPin ??= newPin(cryptoRng);
  g.rt.banishedIds ??= [];
  // Games saved before Name That Tune paused on each song's result went straight to the next names.
  if (g.tune) (g.tune as { resultUp?: boolean }).resultUp ??= false;
  g.rt.pending ??= [];
  g.rt.slots ??= tableSlots(g);
  // Games saved before breakfast revealed one victim at a time carry a single shown flag.
  const oldBreakfast = g as GameState & { breakfastShown?: boolean };
  if (typeof g.breakfastRevealed !== "number") g.breakfastRevealed = oldBreakfast.breakfastShown ? breakfastSteps(g.lastNight) : 0;
  delete oldBreakfast.breakfastShown;
  // Games saved before side missions went to one Traitor carry only a used flag for round 2.
  // A side mission already under way is handed out now, and keeps that flag.
  const old = g as GameState & { stickerUsed?: boolean };
  const stickerUsed = !!old.stickerUsed;
  delete old.stickerUsed;
  if (g.side === undefined) {
    g.side = null;
    if (g.phase === "play" && sideMissionFor(g.settings, g.round) && g.step !== "night") {
      assignSide(g, cryptoRng);
      const side = g.side as SideState | null;
      if (side && side.round === 2) side.used = stickerUsed;
    }
  }
  return g;
}

/**
 * A name as it is stored: compatibility forms folded (NFKC), invisible control and format
 * characters dropped, runs of space collapsed. Two names that look alike on the TV then compare alike.
 */
const cleanName = (raw: string) => raw.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, 30);

export function cleanNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const n = cleanName(raw);
    if (!n || seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    out.push(n);
  }
  return out;
}

export function newGame(id: string, names: string[], rng: Rng, settings: Partial<Settings> = {}): GameState {
  const g: GameState = {
    id, hostPin: newPin(rng), phase: "lobby", settings: applySettings(DEFAULT_SETTINGS, settings), players: [], round: 1, step: "mission",
    missionId: null, usedMissions: [], rt: freshRt(rng, DEFAULT_SETTINGS.banishments), inFireLoop: false, fireId: newId(rng), fireMsg: null,
    lastNight: null, breakfastRevealed: 0, offer: null, recruitNext: false, winner: null,
    suspectTotals: {}, traitorNotes: [], log: [],
    teams: [], missionWinner: null, missionSecond: null, issued: { shield: 0, dagger: 0 }, trivia: null, side: null, timer: null,
    charades: null, tune: null,
  };
  // A game guests sign themselves into starts with whoever the host listed, which may be nobody.
  return setRoster(g, names, rng, g.settings.selfJoin ? 0 : 3);
}

/** A second game: same guests, ids, codes, and links; everything else fresh. */
export function rematch(prev: GameState, rng: Rng): GameState {
  const g = newGame(prev.id, ["a", "b", "c"], rng);
  g.hostPin = prev.hostPin;
  // The round count always starts over at the default; a game is three rounds unless the host
  // changes it in this lobby. Everything else carries over from the game before.
  g.settings = { ...prev.settings, rounds: DEFAULT_SETTINGS.rounds };
  // A guest the host signed out and removed stays gone.
  g.players = prev.players.filter((p) => p.status !== "left").map((p) => ({
    id: p.id, name: p.name, code: p.code, role: "faithful", status: "alive",
    shield: false, dagger: false, out: null, recruited: null, sess: p.sess ?? 0, ...(p.self ? { self: true as const } : {}),
  }));
  g.rev = (prev.rev ?? 0) + 1;
  // The same run for the site's game log: same host, same creation, its milestones kept.
  g.createdAt = prev.createdAt;
  g.hostName = prev.hostName;
  g.startedAt = prev.startedAt;
  g.finishedAt = prev.finishedAt;
  g.peakPlayers = Math.max(prev.peakPlayers ?? 0, prev.players.length);
  g.log.push({ r: 0, t: "A second game begins with the same guests." });
  return g;
}

function setRoster(g: GameState, names: string[], rng: Rng, min = 3): GameState {
  const clean = cleanNames(names);
  if (clean.length < min) fail("Add at least 3 players.");
  if (clean.length > 40) fail("This game supports up to 40 players.");
  const byName = new Map(g.players.map((p) => [p.name.toLowerCase(), p]));
  const taken = new Set(g.players.map((p) => p.code));
  g.players = clean.map((n) => {
    const existing = byName.get(n.toLowerCase());
    if (existing) return { ...existing, name: n };
    return freshPlayer(n, rng, taken);
  });
  return g;
}

const freshPlayer = (name: string, rng: Rng, taken: Set<string>): Player => ({
  id: newId(rng), name, code: makeCode(rng, taken), role: "faithful", status: "alive",
  shield: false, dagger: false, out: null, recruited: null, sess: 0,
});

export const MAX_PLAYERS = 40;

/** A game whose list guests fill in themselves: sign-ups are open, or were. */
export const hasSignUps = (g: GameState) => g.settings.selfJoin || g.players.some((p) => p.self);

/**
 * One more name on a lobby's list, with a code no player or removed guest in this game holds.
 * A name the host removed earlier comes back as a new guest. The old entry stays on the removed
 * list, so that guest's phone and code stay out whatever the host undoes.
 */
export function addPlayer(g: GameState, raw: string, rng: Rng): Player {
  if (g.phase !== "lobby") fail("The game has already started.");
  const name = cleanName(raw);
  if (!name) fail("Enter a name.");
  if (g.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) fail(`${name} is already on the list. Add a last initial.`);
  if (g.players.length >= MAX_PLAYERS) fail(`This game is full at ${MAX_PLAYERS} players.`);
  const p = freshPlayer(name, rng, new Set([...g.players, ...(g.removed ?? [])].map((x) => x.code)));
  g.players.push(p);
  return p;
}

/** A guest signing up at the door by name. Only while the lobby is open and the host takes sign-ups. */
export function signUp(g: GameState, raw: string, rng: Rng): Player {
  if (g.phase !== "lobby") fail("This game has already started. Ask the host to add you to the next one.");
  if (!g.settings.selfJoin) fail((g.players.some((p) => p.self) ? "Sign-ups are closed." : "The host is entering the names for this game.") + " Ask the host to add you.");
  // A typed name must read as one on the TV: at least one letter or digit.
  const name = cleanName(raw).slice(0, SIGNUP_NAME_MAX).trim();
  if (!/[\p{L}\p{N}]/u.test(name)) fail("Enter a name.");
  const holder = g.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (holder) fail(`${holder.name} is already signed up. If that's someone else, add a last initial. If it's you, see the host.`);
  const p = addPlayer(g, name, rng);
  p.self = true;
  return p;
}

const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const uniq = (a: string[]) => [...new Set(a.map(String))];

/** Spotify playlist and album links, with any tracking query dropped. */
const SPOTIFY_RE = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:playlist|album)\/[A-Za-z0-9]+/;

/** `base` with the fields of `x` applied, each one checked and clamped. Throws on a choice that can't be played. */
export function applySettings(base: Settings, x: Partial<Settings>): Settings {
  const s: Settings = { ...base };
  if (x.traitors !== undefined) s.traitors = clampInt(x.traitors, 1, 8, s.traitors);
  if (x.murders !== undefined) s.murders = clampInt(x.murders, 1, 3, s.murders);
  if (x.endgameAt !== undefined) s.endgameAt = clampInt(x.endgameAt, 3, 15, s.endgameAt);
  if (x.discussion !== undefined) s.discussion = clampInt(x.discussion, 1, 30, s.discussion);
  if (x.recruitment !== undefined) s.recruitment = !!x.recruitment;
  if (x.selfJoin !== undefined) s.selfJoin = !!x.selfJoin;
  if (x.banishments !== undefined) s.banishments = clampInt(x.banishments, 1, 3, s.banishments);
  if (x.rounds !== undefined) s.rounds = clampInt(x.rounds, 2, 6, s.rounds);
  if (x.missions !== undefined) {
    const ids = uniq(Array.isArray(x.missions) ? x.missions : []).filter((id) => missionById(id));
    if (!ids.length) fail("Pick at least one mission.");
    s.missions = ids;
  }
  if (x.sideMissions !== undefined) {
    // One per round from round 2; "" leaves that round without one. Never the same mission twice.
    const seen = new Set<string>();
    const list = (Array.isArray(x.sideMissions) ? x.sideMissions : []).slice(0, 5).map((raw) => {
      const id = String(raw ?? "");
      if (!sideMissionDef(id) || seen.has(id)) return "";
      seen.add(id);
      return id;
    });
    while (list.length && list[list.length - 1] === "") list.pop();
    s.sideMissions = list;
  }
  if (x.watcher !== undefined) s.watcher = cleanName(String(x.watcher ?? ""));
  if (x.triviaCategories !== undefined)
    s.triviaCategories = uniq(Array.isArray(x.triviaCategories) ? x.triviaCategories : []).filter((id) => TRIVIA_CATEGORIES.some((c) => c.id === id));
  if (x.title !== undefined) s.title = cleanName(String(x.title ?? "")).slice(0, 40) || DEFAULT_TITLE;
  if (x.playlistUrl !== undefined) {
    const u = String(x.playlistUrl ?? "").trim();
    if (u && !SPOTIFY_RE.test(u)) fail("Paste a Spotify playlist link, or leave it empty for the house playlist.");
    s.playlistUrl = u ? u.split("?")[0].slice(0, 120) : "";
  }
  return s;
}

/** True for a Traitor, and for a Faithful who accepted tonight's recruitment letter. */
export function isEffectiveTraitor(g: GameState, subs: Subs, pid: string): boolean {
  const p = find(g, pid);
  if (!p) return false;
  if (p.role === "traitor") return true;
  return (
    g.phase === "play" && g.step === "night" && g.offer?.status === "pending" && g.offer.target === pid &&
    subs.offerResp?.target === pid && subs.offerResp.accepted === true
  );
}

export function pendingOfferFor(g: GameState, subs: Subs, pid: string): boolean {
  return (
    g.phase === "play" && g.step === "night" && g.offer?.status === "pending" && g.offer.target === pid &&
    !(subs.offerResp && subs.offerResp.target === pid)
  );
}

/** Who a night chooser may target. */
export function nightTargets(g: GameState, subs: Subs, pid: string): Player[] {
  const others = alive(g).filter((p) => p.id !== pid);
  if (!isEffectiveTraitor(g, subs, pid)) return others;
  return others.filter((p) => !isEffectiveTraitor(g, subs, p.id));
}

/** How many names a Traitor picks tonight: the murder count, capped by the targets without a Shield. */
export function murderCount(g: GameState, subs: Subs, pid: string): number {
  return Math.min(g.settings.murders, nightTargets(g, subs, pid).filter((p) => !p.shield).length);
}

export function voteCandidates(g: GameState): Player[] {
  return g.rt.tie.length ? alive(g).filter((p) => g.rt.tie.includes(p.id)) : alive(g);
}
export function eligibleVoters(g: GameState): Player[] {
  return alive(g).filter((p) => !g.rt.tie.includes(p.id));
}

export function tallyShown(g: GameState): Record<string, number> {
  const t: Record<string, number> = {};
  for (const [, target, w] of g.rt.order.slice(0, g.rt.shown)) t[target] = (t[target] || 0) + w;
  return t;
}

export interface Outcome {
  state: GameState;
  narration?: string;
}

function checkWin(g: GameState): boolean {
  if (g.phase !== "play") return false;
  const t = aliveTraitors(g).length;
  const f = aliveFaithful(g).length;
  if (t === 0) return finish(g, "faithful"), true;
  // No parity rule: the Traitors win only at the Fire of Truth, or once no Faithful is left.
  if (f === 0) return finish(g, "traitors"), true;
  return false;
}

/** This round's side mission and its Traitor, live from breakfast until the Round Table opens voting. */
export function liveSide(g: GameState): { mission: SideMission; assignee: string } | null {
  const side = g.side;
  if (g.phase !== "play" || g.inFireLoop || !side || side.round !== g.round || side.used) return null;
  const mission = sideMissionFor(g.settings, g.round);
  if (!mission) return null;
  const open = g.step === "breakfast" || g.step === "mission" || (g.step === "roundtable" && g.rt.stage === "discuss");
  return open ? { mission, assignee: side.assignee } : null;
}

/**
 * Hands this round's side mission to one alive Traitor, at random. Never the same Traitor as the
 * last side mission while another Traitor is alive to take it.
 */
function assignSide(g: GameState, rng: Rng) {
  if (!sideMissionFor(g.settings, g.round)) return;
  const pool = aliveTraitors(g).map((p) => p.id);
  const fresh = pool.filter((id) => id !== g.side?.assignee);
  const from = fresh.length ? fresh : pool;
  if (!from.length) {
    g.side = null;
    return;
  }
  const assignee = shuffle(from, rng)[0];
  g.side = { round: g.round, assignee, used: false };
  g.log.push({ r: g.round, t: `${nm(g, assignee)} has the round ${g.round} side mission.`, secret: true });
}
function finish(g: GameState, w: "faithful" | "traitors") {
  g.winner = w;
  g.phase = "over";
  g.log.push({ r: g.round, t: w === "faithful" ? "The Faithful win." : "The Traitors win." });
}
function winLine(g: GameState) {
  return g.winner === "faithful" ? LINES.winF() : LINES.winT(listNames(aliveTraitors(g).map((p) => p.name)));
}

function openFire(g: GameState, rng: Rng) {
  g.step = "fire";
  g.inFireLoop = false;
  g.fireId = newId(rng);
  g.fireMsg = null;
}

function requirePlay(g: GameState) {
  if (g.phase !== "play") fail("The game is not running.");
}
const rtStep = (g: GameState) => g.phase === "play" && (g.step === "roundtable");

const tokenName = (k: "shield" | "dagger") => (k === "shield" ? "Shield" : "Dagger");

/** Teams a room mission deals by default: about four to a team, never fewer than two teams. */
export const defaultTeamCount = (alive: number) => Math.max(2, Math.round(alive / 4));

/**
 * Issue a Shield or Dagger. Shields are uncapped (a winning team takes one each); a player holds at
 * most one. One Dagger is in play at a time, issued at most once a round.
 */
function giveToken(g: GameState, kind: "shield" | "dagger", pid: string) {
  const p = find(g, pid);
  if (!p || p.status !== "alive") fail("Choose a player who is still in the game.");
  if (p![kind]) fail(`${p!.name} already holds the ${tokenName(kind)}.`);
  if (kind === "dagger" && g.issued.dagger >= 1) fail("A Dagger has already been issued this round. Take it back first to move it.");
  if (kind === "dagger") g.players.forEach((x) => (x.dagger = false));
  p![kind] = true;
  g.issued[kind] += 1;
  g.log.push({ r: g.round, t: `${p!.name} received the ${tokenName(kind)}.`, secret: true });
}

/** A mission's Shield, to an alive player who doesn't hold one yet. */
function awardShield(g: GameState, pid: string) {
  const p = find(g, pid);
  if (p && p.status === "alive" && !p.shield) giveToken(g, "shield", pid);
}

/**
 * A mission's Dagger, to one random alive player from `pool`. Never to a Shield holder while
 * someone else in the pool can take it. Skipped when a Dagger is already out this round.
 */
function awardDagger(g: GameState, pool: string[], rng: Rng) {
  if (g.issued.dagger >= 1) return;
  const live = pool.filter((id) => find(g, id)?.status === "alive");
  const free = live.filter((id) => !find(g, id)!.shield);
  const from = free.length ? free : live;
  if (from.length) giveToken(g, "dagger", shuffle(from, rng)[0]);
}

/** A team mission's result: a Shield for every alive member of the first team, the Dagger to one of the second. */
function rankTeams(g: GameState, first: string, second: string, rng: Rng) {
  const a = g.teams.find((t) => t.name === first);
  const b = g.teams.find((t) => t.name === second);
  if (!a || !b) fail("There's no team by that name this round.");
  if (first === second) fail("Choose two different teams.");
  if (g.missionWinner) fail(`Team ${g.missionWinner} has already won this mission.`);
  g.missionWinner = a!.name;
  g.missionSecond = b!.name;
  g.log.push({ r: g.round, t: `Team ${a!.name} won the mission. Team ${b!.name} came second.` });
  for (const id of a!.members) awardShield(g, id);
  awardDagger(g, b!.members, rng);
}

/** The open question's answers from alive players, scored, and the question closed. */
export function closeTriviaQuestion(g: GameState, subs: Subs) {
  const t = g.trivia;
  if (!t || t.status !== "question") fail("No question is open.");
  const q = t!.questions[t!.index];
  if (!q) fail("No question is open.");
  const live = new Set(alive(g).map((p) => p.id));
  const got = Object.fromEntries(Object.entries(subs.trivia[q.id] ?? {}).filter(([pid]) => live.has(pid)));
  t!.answers[q.id] = got;
  for (const [pid, ans] of Object.entries(got)) t!.scores[pid] = (t!.scores[pid] ?? 0) + triviaScore(ans.choice === q.correct, ans.ms);
  t!.status = "results";
}

/** When the open trivia question closes itself (server ms), or null when none is open. */
export function triviaDue(g: GameState): number | null {
  if (g.phase !== "play" || g.step !== "mission" || g.trivia?.status !== "question") return null;
  return g.trivia.startedAt + TRIVIA_SECONDS * 1000 + TRIVIA_GRACE_MS;
}

/* ---------------- name that tune ---------------- */

/** Every alive player goes this many times, once a cycle. */
export const TUNE_CYCLES = 4;
/** A song's points: 1, and double in the last cycle. */
export const tunePoints = (cycle: number) => (cycle === TUNE_CYCLES ? 2 : 1);

/** Name That Tune is on and not yet awarded. */
export const tuneRunning = (g: GameState) => g.phase === "play" && g.step === "mission" && g.tune?.status === "running";

/**
 * Groups of three, in order. A remainder of 1 joins the last group (a four); a remainder of 2 joins
 * the last two (two fours). Fewer than six can't make two fours, so five play as one group.
 */
export function chunkGroups(ids: string[]): string[][] {
  const n = ids.length;
  const k = Math.floor(n / 3);
  if (k <= 1) return n ? [ids.slice()] : [];
  const sizes = Array<number>(k).fill(3);
  for (let i = 0; i < n % 3; i++) sizes[k - 1 - i] += 1;
  const out: string[][] = [];
  let at = 0;
  for (const size of sizes) {
    out.push(ids.slice(at, at + size));
    at += size;
  }
  return out;
}

/** The whole draw: four cycles, each a fresh shuffle of `ids` in groups, so everyone is up once a cycle. */
export function tuneDraw(ids: string[], rng: Rng): { groups: string[][]; cycles: number[] } {
  const groups: string[][] = [];
  const cycles: number[] = [];
  for (let c = 1; c <= TUNE_CYCLES; c++) {
    for (const group of chunkGroups(shuffle(ids, rng))) {
      groups.push(group);
      cycles.push(c);
    }
  }
  return { groups, cycles };
}

/** Points so far, by player. Only players who got a song are listed. */
export function tuneScores(t: TuneState): Record<string, number> {
  const scores: Record<string, number> = {};
  t.results.forEach((pid, i) => {
    if (pid) scores[pid] = (scores[pid] ?? 0) + tunePoints(t.cycles[i]);
  });
  return scores;
}

/**
 * Who gets a Shield: everyone at or above the third-best score among `eligible` players with a
 * point. That is the top three, every tie at the cutoff, and everyone tied for first however many.
 */
export function tuneShieldWinners(scores: Record<string, number>, eligible: string[]): string[] {
  const ranked = eligible.filter((id) => (scores[id] ?? 0) >= 1).sort((a, b) => scores[b] - scores[a]);
  if (!ranked.length) return [];
  const cutoff = scores[ranked[Math.min(2, ranked.length - 1)]];
  return ranked.filter((id) => scores[id] >= cutoff);
}

/**
 * The awards, on whatever was scored: Shields to the winners, then the Dagger to one random alive
 * player without a Shield. No Dagger if nobody is left without one, or one is already out this round.
 */
function awardTune(g: GameState, t: TuneState, rng: Rng) {
  t.status = "done";
  t.shields = tuneShieldWinners(tuneScores(t), alive(g).map((p) => p.id));
  for (const id of t.shields) awardShield(g, id);
  const free = alive(g).filter((p) => !p.shield).map((p) => p.id);
  if (free.length && g.issued.dagger < 1) giveToken(g, "dagger", shuffle(free, rng)[0]);
  g.log.push({ r: g.round, t: "Name That Tune finished. Shields to the top scores, the Dagger to one more." });
}

/** The running mission, for actions that need one. */
function liveTune(g: GameState): TuneState {
  requirePlay(g);
  if (!tuneRunning(g)) fail("Name That Tune isn't running.");
  return g.tune!;
}

/* ---------------- charades relay ---------------- */

export const CHARADES_TEAMS = 3;
export const CHARADES_SECONDS_CHOICES = [60, 90, 120] as const;
export const CHARADES_TIEBREAK_SECONDS = 30;
/** A Got it or Pass this soon after the buzzer still counts: the host's tap was in flight. */
export const CHARADES_GRACE_MS = 1000;

/** Which relay this game is on: the one running, or else the one the host picked. */
const relayOf = (g: GameState) => relayFor(g.charades ? (g.charades.mission ?? "charades") : g.missionId);

/** The relay in progress, for actions that need one. */
function liveCharades(g: GameState): CharadesState {
  requirePlay(g);
  const c = g.charades;
  if (g.step !== "mission" || !c) return fail(`${cap(relayOf(g).the)} isn't running.`);
  return c;
}

/** The next title for this team: the shared deck first, then the team's own passed titles. */
function drawTitle(c: CharadesState, team: string): string | null {
  return c.deck.shift() ?? c.pile[team]?.shift() ?? null;
}

/** The team at `turnIndex` gets in position. No title is drawn and no clock runs until the host starts it. */
function readyTurn(g: GameState, c: CharadesState) {
  c.status = "ready";
  c.current = null;
  c.endsAt = null;
  c.pausedMs = null;
  g.timer = null;
}

function beginTurn(g: GameState, c: CharadesState, now: number) {
  const ms = c.seconds * 1000;
  c.status = "turn";
  c.current = drawTitle(c, c.order[c.turnIndex]);
  c.endsAt = now + ms;
  c.pausedMs = null;
  g.timer = { running: true, endsAt: now + ms, remainingMs: ms };
}

/** Time's up. A title still on screen goes back to this team only: everyone else has seen it. */
function endTurn(g: GameState, c: CharadesState) {
  const team = c.order[c.turnIndex];
  if (c.current) (c.pile[team] ??= []).push(c.current);
  c.current = null;
  c.endsAt = null;
  c.pausedMs = null;
  c.status = "between";
  g.timer = { running: false, endsAt: null, remainingMs: 0 };
}

/** Got it or Pass. One that lands after the clock (and its grace) only ends the turn. */
function charadesCall(g: GameState, got: boolean, now: number) {
  const c = liveCharades(g);
  if (c.status !== "turn") fail("No team is playing right now.");
  if (c.endsAt !== null && now > c.endsAt + CHARADES_GRACE_MS) return endTurn(g, c);
  if (!c.current) fail(`Out of ${relayOf(g).unit}s. End the turn.`);
  const team = c.order[c.turnIndex];
  if (got) c.scores[team] = (c.scores[team] ?? 0) + 1;
  else (c.pile[team] ??= []).push(c.current!);
  c.current = drawTitle(c, team);
}

export function applyHost(input: GameState, subs: Subs, a: HostAction, rng: Rng = cryptoRng, now = Date.now()): Outcome {
  const g: GameState = structuredClone(input);
  let narration: string | undefined;
  switch (a.type) {
    case "roster.set":
      if (g.phase !== "lobby") fail("The roster is locked once roles are dealt.");
      // A whole-list save from a screen a few seconds old would drop whoever signed up since.
      if (hasSignUps(g)) fail("Guests sign themselves in for this game. Add or remove a guest one at a time.");
      setRoster(g, a.names, rng);
      // A signed-out guest whose name is typed in again is on the list afresh; drop the old entry.
      g.removed = (g.removed ?? []).filter((r) => !g.players.some((p) => p.name.toLowerCase() === r.name.toLowerCase()));
      break;
    case "roster.add":
      if (g.phase !== "lobby") fail("The roster is locked once roles are dealt.");
      addPlayer(g, a.name, rng);
      break;
    case "roster.rename": {
      const p = find(g, a.pid);
      if (!p) fail("That guest isn't in this game.");
      const name = cleanName(a.name);
      if (!name) fail("Enter a name.");
      if (g.players.some((x) => x.id !== a.pid && x.name.toLowerCase() === name.toLowerCase())) fail(`${name} is already on the list.`);
      p!.name = name;
      break;
    }
    case "player.regenerateCode": {
      const p = find(g, a.pid);
      if (!p) fail("That guest isn't in this game.");
      p!.code = makeCode(rng, new Set(g.players.map((x) => x.code)));
      p!.sess = (p!.sess ?? 0) + 1;
      break;
    }
    case "pin.set": {
      // The host's own choice of PIN: six digits, however they were spaced. Phones already on the host screen stay on it.
      const pin = a.pin.replace(/[\s-]/g, "");
      if (!/^\d{6}$/.test(pin)) fail("A host PIN is six digits.");
      g.hostPin = pin;
      break;
    }
    case "player.signOut": {
      const p = find(g, a.pid);
      if (!p || p.status === "left") fail("That guest isn't in this game.");
      p!.sess = (p!.sess ?? 0) + 1;
      if (g.phase === "lobby") {
        // Before the deal, signing out just takes them off the list. The host can bring them back.
        g.players = g.players.filter((x) => x.id !== p!.id);
        g.removed = [...(g.removed ?? []).filter((x) => x.id !== p!.id), p!];
        break;
      }
      // After the deal they're gone for good: off every roster, never alive, never counted.
      scrubLeft(g, p!.id);
      g.log.push({ r: g.round, t: `${p!.name} left the game.` });
      // A side mission still to play goes to another Traitor.
      if (g.side?.assignee === p!.id && !g.side.used && g.side.round === g.round) {
        g.side = null;
        assignSide(g, rng);
      }
      if (checkWin(g)) {
        narration = winLine(g);
        break;
      }
      narration = settleTableAfterLeft(g);
      break;
    }
    case "player.restore": {
      if (g.phase !== "lobby") fail("Guests can only come back before the roles are dealt.");
      const r = (g.removed ?? []).find((x) => x.id === a.pid);
      if (!r) fail("That guest isn't signed out.");
      if (g.players.length >= MAX_PLAYERS) fail("This game supports up to 40 players.");
      if (g.players.some((x) => x.name.toLowerCase() === r!.name.toLowerCase())) fail(`${r!.name} is already on the list.`);
      const taken = new Set(g.players.map((x) => x.code));
      const code = taken.has(r!.code) ? makeCode(rng, taken) : r!.code;
      g.players.push({ ...r!, code, status: "alive" });
      g.removed = (g.removed ?? []).filter((x) => x.id !== r!.id);
      break;
    }
    case "settings.set": {
      if (g.phase !== "lobby") fail("Settings are locked once roles are dealt.");
      g.settings = applySettings(g.settings, a.settings);
      break;
    }
    case "deal": {
      if (g.phase !== "lobby") fail("Roles are already dealt.");
      const n = g.players.length;
      if (n < 5) fail("You need at least 5 players to deal.");
      if (g.settings.traitors >= n / 2) fail("Use fewer Traitors than half the players.");
      const tIds = new Set(shuffle(g.players.map((p) => p.id), rng).slice(0, g.settings.traitors));
      g.players.forEach((p) => (p.role = tIds.has(p.id) ? "traitor" : "faithful"));
      g.phase = "reveal";
      g.log.push({ r: 0, t: `${n} players. ${g.settings.traitors} Traitors chosen in secret.` });
      break;
    }
    case "start":
      if (g.phase !== "reveal") fail(g.phase === "lobby" ? "Deal the roles first." : "The game has already started.");
      // The TV shows the welcome first; round 1 begins when the host taps Begin.
      g.phase = "welcome";
      g.round = 1;
      g.step = "mission";
      g.rt = freshRt(rng, tableSlots(g));
      break;
    case "begin":
      if (g.phase !== "welcome") fail("Begin round 1 from the welcome screen.");
      g.phase = "play";
      g.log.push({ r: 1, t: "The game begins." });
      narration = checkWin(g) ? winLine(g) : LINES.welcome();
      break;
    case "mission.pick":
      requirePlay(g);
      if (g.step !== "mission") fail("Missions happen during the Mission step.");
      if (!missionsFor(g.settings).some((m) => m.id === a.id)) fail("Unknown mission.");
      if (g.charades && g.charades.status !== "done" && a.id !== relayOf(g).id) fail(`Finish ${relayOf(g).the} first.`);
      if (tuneRunning(g) && a.id !== "tune") fail("Finish Name That Tune first.");
      g.missionId = a.id;
      if (!g.usedMissions.includes(a.id)) g.usedMissions.push(a.id);
      break;
    case "token.give":
      requirePlay(g);
      giveToken(g, a.kind, a.pid);
      break;
    case "token.take": {
      requirePlay(g);
      const p = find(g, a.pid);
      if (!p || !p[a.kind]) fail(`That player doesn't hold the ${tokenName(a.kind)}.`);
      p![a.kind] = false;
      g.issued[a.kind] = Math.max(0, g.issued[a.kind] - 1);
      g.log.push({ r: g.round, t: `The host took back ${p!.name}'s ${tokenName(a.kind)}.`, secret: true });
      break;
    }
    case "teams.deal": {
      requirePlay(g);
      if (g.step !== "mission") fail("Deal teams during the Mission.");
      if (g.charades && g.charades.status !== "done") fail(`${cap(relayOf(g).the)} is running. Finish it before re-dealing.`);
      g.charades = null;
      const ids = shuffle(alive(g).map((p) => p.id), rng);
      const names = teamNamesFor(g.missionId);
      // About four to a team: 16 alive deal four teams, 7 alive deal two.
      const n = a.count === undefined ? Math.min(names.length, defaultTeamCount(ids.length)) : clampInt(a.count, 2, names.length, 2);
      if (ids.length < n) fail("Not enough players for that many teams.");
      g.teams = names.slice(0, n).map((name) => ({ name, members: [] as string[] }));
      ids.forEach((id, i) => g.teams[i % n].members.push(id));
      g.missionWinner = null;
      g.missionSecond = null;
      break;
    }
    case "mission.rank":
      requirePlay(g);
      if (g.step !== "mission") fail("Mark the result during the Mission.");
      if (isRelay(g.missionId)) fail(`${relayOf(g).short} ranks the teams itself when it finishes.`);
      rankTeams(g, a.first, a.second, rng);
      break;
    case "charades.start": {
      requirePlay(g);
      // Heads Up is this relay with its own words: it runs when the host has picked it.
      const relay = relayFor(g.missionId);
      if (g.step !== "mission") fail(`${relay.short} runs during the Mission.`);
      if (g.charades && g.charades.status !== "done") fail(`${cap(relayOf(g).the)} is already running.`);
      if (!missionsFor(g.settings).some((m) => m.id === relay.id)) fail("Unknown mission.");
      if (g.teams.length !== CHARADES_TEAMS) fail("Deal three teams first.");
      if (g.missionWinner) fail(`Team ${g.missionWinner} has already won this mission.`);
      const seconds = a.seconds ?? CHARADES_SECONDS;
      if (!(CHARADES_SECONDS_CHOICES as readonly number[]).includes(seconds)) fail("Choose 60, 90, or 120 seconds a team.");
      const names = g.teams.map((t) => t.name);
      g.missionId = relay.id;
      if (!g.usedMissions.includes(relay.id)) g.usedMissions.push(relay.id);
      g.charades = {
        ...(relay.id === "headsup" ? { mission: "headsup" as const } : {}),
        status: "rules", order: names, turnIndex: 0, deck: shuffle([...relay.deck], rng), current: null,
        pile: Object.fromEntries(names.map((n) => [n, []])), scores: Object.fromEntries(names.map((n) => [n, 0])),
        seconds, endsAt: null, pausedMs: null, tied: [], winner: null,
      };
      g.timer = null;
      break;
    }
    case "charades.begin": {
      const c = liveCharades(g);
      if (c.status !== "rules" && c.status !== "tiebreak") fail("Begin the first turn from the rules, or the tiebreak.");
      c.turnIndex = 0;
      readyTurn(g, c);
      break;
    }
    case "charades.go": {
      const c = liveCharades(g);
      if (c.status !== "ready") fail("Begin the turn first.");
      beginTurn(g, c, now);
      break;
    }
    case "charades.pause": {
      // A pause is for arguments and spills: the title stays up, Got it and Pass still count.
      const c = liveCharades(g);
      if (c.status !== "turn") fail("No team is playing right now.");
      if (c.endsAt === null) fail("The clock is already paused.");
      const left = c.endsAt! - now;
      if (left <= 0) fail("Time's up. End the turn.");
      c.pausedMs = left;
      c.endsAt = null;
      g.timer = { running: false, endsAt: null, remainingMs: left };
      break;
    }
    case "charades.resume": {
      const c = liveCharades(g);
      if (c.status !== "turn" || c.pausedMs == null) fail("The clock isn't paused.");
      const left = c.pausedMs!;
      c.endsAt = now + left;
      c.pausedMs = null;
      g.timer = { running: true, endsAt: now + left, remainingMs: left };
      break;
    }
    case "charades.got":
    case "charades.pass":
      charadesCall(g, a.type === "charades.got", now);
      break;
    case "charades.endTurn": {
      const c = liveCharades(g);
      if (c.status !== "turn") fail("No team is playing right now.");
      endTurn(g, c);
      break;
    }
    case "charades.nextTeam": {
      const c = liveCharades(g);
      if (c.status !== "between") fail("End this turn first.");
      if (c.turnIndex + 1 >= c.order.length) fail("Every team has played. Tap Finish.");
      c.turnIndex += 1;
      readyTurn(g, c);
      break;
    }
    case "charades.finish": {
      const c = liveCharades(g);
      if (c.status !== "between" || c.turnIndex + 1 < c.order.length) fail("Let every team play first.");
      const best = Math.max(...c.order.map((t) => c.scores[t] ?? 0));
      const top = c.order.filter((t) => (c.scores[t] ?? 0) === best);
      if (top.length > 1) {
        c.status = "tiebreak";
        c.tied = top;
        c.order = top;
        c.turnIndex = 0;
        c.seconds = CHARADES_TIEBREAK_SECONDS;
        g.log.push({ r: g.round, t: `${relayOf(g).short}: ${listNames(top.map((t) => `Team ${t}`))} tied. Tiebreak.` });
        break;
      }
      const winner = top[0];
      // Second place: the best of the rest. A tie for second is settled at random.
      const rest = Object.keys(c.scores).filter((t) => t !== winner);
      const best2 = Math.max(...rest.map((t) => c.scores[t] ?? 0));
      const second = shuffle(rest.filter((t) => (c.scores[t] ?? 0) === best2), rng)[0];
      rankTeams(g, winner, second, rng);
      c.winner = winner;
      c.status = "done";
      g.timer = null;
      break;
    }
    case "trivia.start":
      requirePlay(g);
      if (g.step !== "mission") fail("Trivia runs during the Mission.");
      if (g.trivia && g.trivia.status !== "done") fail("A Trivia Sprint is already running.");
      if (tuneRunning(g)) fail("Finish Name That Tune first.");
      g.missionId = "trivia";
      if (!g.usedMissions.includes("trivia")) g.usedMissions.push("trivia");
      g.trivia = {
        runId: newId(rng), questions: drawTrivia(g.settings.triviaCategories, rng), status: "question", index: 0, startedAt: now,
        answers: {}, scores: {}, awarded: false,
      };
      break;
    case "trivia.next":
      // The question closes itself when time is up (see the service); this is the manual close.
      requirePlay(g);
      closeTriviaQuestion(g, subs);
      break;
    case "trivia.advance": {
      requirePlay(g);
      const t = g.trivia;
      if (!t || t.status !== "results") fail("Show this question's results first.");
      if (t!.index + 1 >= t!.questions.length) t!.status = "done";
      else {
        t!.index += 1;
        t!.status = "question";
        t!.startedAt = now;
      }
      break;
    }
    case "trivia.finish": {
      requirePlay(g);
      const t = g.trivia;
      if (!t || t.awarded || (t.status !== "results" && t.status !== "done")) fail("There's no finished Trivia Sprint to award.");
      // Shuffled first, so a tie at third or tenth place falls at random.
      const score = (id: string) => t!.scores[id] ?? 0;
      const ranked = shuffle(alive(g), rng).sort((x, y) => score(y.id) - score(x.id)).filter((p) => score(p.id) > 0);
      for (const p of ranked.slice(0, 3)) awardShield(g, p.id);
      awardDagger(g, ranked.slice(3, 10).map((p) => p.id), rng);
      t!.status = "done";
      t!.awarded = true;
      g.log.push({ r: g.round, t: "Trivia Sprint finished. Shields to the top three, the Dagger to one more." });
      break;
    }
    case "tune.start": {
      requirePlay(g);
      if (g.step !== "mission") fail("Name That Tune runs during the Mission.");
      if (!missionsFor(g.settings).some((m) => m.id === "tune")) fail("Unknown mission.");
      if (tuneRunning(g)) fail("Name That Tune is already running.");
      if (g.tune?.status === "done") fail("Name That Tune has already run this round. Undo to reopen it.");
      if (g.trivia && g.trivia.status !== "done") fail("Finish the Trivia Sprint first.");
      if (g.charades && g.charades.status !== "done") fail(`Finish ${relayOf(g).the} first.`);
      const ids = alive(g).map((p) => p.id);
      if (ids.length < 3) fail("Name That Tune needs at least three players.");
      g.missionId = "tune";
      if (!g.usedMissions.includes("tune")) g.usedMissions.push("tune");
      g.tune = { status: "running", ...tuneDraw(ids, rng), results: [], resultUp: false, shields: [] };
      break;
    }
    case "tune.score": {
      const t = liveTune(g);
      if (t.resultUp) fail("Tap Next song first.");
      const group = t.groups[t.results.length];
      if (a.pid !== null) {
        if (!group.includes(a.pid)) fail("That player isn't up for this song.");
        if (find(g, a.pid)?.status !== "alive") fail("Choose a player who is still in the game.");
      }
      t.results.push(a.pid);
      // The room sees who got it before the next names go up. The last song awards on Next song.
      t.resultUp = true;
      break;
    }
    case "tune.next": {
      const t = liveTune(g);
      if (!t.resultUp) fail("Score this song first.");
      t.resultUp = false;
      if (t.results.length >= t.groups.length) awardTune(g, t, rng);
      break;
    }
    case "tune.undo": {
      const t = liveTune(g);
      if (!t.results.length) fail("No song has been scored yet.");
      t.results.pop();
      t.resultUp = false;
      break;
    }
    case "tune.end":
      awardTune(g, liveTune(g), rng);
      break;
    case "sticker.murder": {
      if (!rtStep(g) || !sideMissionFor(g.settings, g.round) || g.inFireLoop || g.rt.stage !== "discuss")
        fail(`The side mission murder only happens at the Round Table in round ${sideMissionsFor(g.settings).map((m) => m.round).join(" or ") || "none"}, before voting opens.`);
      if (g.side?.round === g.round && g.side.used) fail("This round's side mission murder has already happened.");
      if (!liveSide(g)) fail("No Traitor has a side mission this round.");
      const p = find(g, a.pid);
      if (!p || p.status !== "alive") fail("Choose a player who is still in the game.");
      p!.status = "murdered";
      p!.out = { r: g.round, how: "sticker" };
      p!.shield = false;
      p!.dagger = false;
      g.side!.used = true;
      if (g.offer?.status === "pending" && g.offer.target === p!.id) g.offer.status = "lapsed";
      g.log.push({ r: g.round, t: LINES.sticker(p!.name) });
      narration = LINES.sticker(p!.name);
      if (checkWin(g)) narration = winLine(g);
      break;
    }
    case "timer.set":
      requirePlay(g);
      if (g.charades?.status === "turn" && g.step === "mission") fail(`The ${relayOf(g).short} clock runs itself. End the turn instead.`);
      g.timer = { running: false, endsAt: null, remainingMs: clampInt(a.seconds, 0, 3600, 0) * 1000 };
      break;
    case "timer.toggle": {
      requirePlay(g);
      if (g.charades?.status === "turn" && g.step === "mission") fail(`The ${relayOf(g).short} clock runs itself. End the turn instead.`);
      const t = g.timer;
      if (t?.running) g.timer = { running: false, endsAt: null, remainingMs: Math.max(0, (t.endsAt ?? now) - now) };
      else if (t && t.remainingMs > 0) g.timer = { running: true, endsAt: now + t.remainingMs, remainingMs: t.remainingMs };
      else fail("Set the timer first.");
      break;
    }
    case "game.rematch":
      // rematch() sets its own revision, carried on from this game's.
      return { state: rematch(input, rng), narration: LINES.welcome() };
    case "goto.roundtable":
      requirePlay(g);
      if (g.step !== "mission") fail("The Round Table follows the Mission.");
      if (tuneRunning(g)) fail("End Name That Tune first.");
      g.step = "roundtable";
      g.missionId = null;
      g.rt = freshRt(rng, tableSlots(g));
      // The discussion clock is ready on the TV; the host starts it.
      g.timer = { running: false, endsAt: null, remainingMs: g.settings.discussion * 60_000 };
      break;
    case "rt.openVoting":
      if (!rtStep(g) || g.rt.stage !== "discuss") fail("Voting can only open after discussion.");
      g.rt.stage = "voting";
      break;
    case "rt.closeVoting": {
      if (!rtStep(g) || g.rt.stage !== "voting") fail("Voting is not open.");
      const voters = new Set(eligibleVoters(g).map((p) => p.id));
      const cands = new Set(voteCandidates(g).map((p) => p.id));
      const entries = Object.entries(subs.votes)
        .filter(([v, t]) => voters.has(v) && cands.has(t) && v !== t)
        .map(([v, t]) => [v, t, find(g, v)!.dagger ? 2 : 1] as [string, string, number]);
      if (!entries.length) {
        if (!a.force) fail("Nobody has voted yet.");
        // Everyone abstained: a tie among every candidate, settled by lot.
        toLots(g, [...cands]);
        g.log.push({ r: g.round, t: "Nobody voted. Lots will be drawn." });
        break;
      }
      g.rt.order = shuffle(entries, rng);
      g.rt.shown = 0;
      g.rt.stage = "revealing";
      break;
    }
    case "rt.revealNext":
      if (!rtStep(g) || g.rt.stage !== "revealing") fail("No votes to reveal.");
      g.rt.shown = Math.min(g.rt.order.length, g.rt.shown + 1);
      break;
    case "rt.revealAll":
      if (!rtStep(g) || g.rt.stage !== "revealing") fail("No votes to reveal.");
      g.rt.shown = g.rt.order.length;
      break;
    case "rt.banish": {
      if (!rtStep(g) || g.rt.stage !== "revealing") fail("Reveal the votes first.");
      if (g.rt.shown < g.rt.order.length) fail("Reveal every vote first.");
      const t = tallyShown(g);
      const isAlive = (id: string) => find(g, id)?.status === "alive";
      // A revote is between the tied players, votes or not. The first vote only counts players who got votes.
      const cands = g.rt.tie.length ? g.rt.tie.filter(isAlive) : Object.keys(t).filter((id) => (t[id] ?? 0) > 0 && isAlive(id));
      const { clear, tied } = decideBanished(cands, t, g.rt.slots, rng);
      narration = settleVote(g, clear, tied, rng);
      break;
    }
    case "rt.drawLots": {
      if (!rtStep(g) || g.rt.stage !== "lots" || !g.rt.tie.length) fail("Lots are drawn only when a tie can't be voted out.");
      const drawn = shuffle(g.rt.tie, rng).slice(0, g.rt.slots);
      g.log.push({ r: g.round, t: `Drawn by lot: ${listNames(drawn.map((id) => nm(g, id)))}.` });
      g.rt.tie = [];
      g.rt.banishedIds = drawn;
      narration = banishNext(g);
      break;
    }
    case "rt.revealRole": {
      if (!rtStep(g) || g.rt.stage !== "banished") fail("Nobody is waiting to be revealed.");
      g.rt.stage = "revealed";
      const p = find(g, g.rt.banishedId!)!;
      // Logged here, not at the banishment, so no screen carries the role before this tap.
      g.log.push({ r: g.round, t: `Banished: ${p.name} (${p.role === "traitor" ? "Traitor" : "Faithful"}).` });
      narration = p.role === "traitor" ? LINES.wasTraitor(p.name) : LINES.wasFaithful(p.name);
      break;
    }
    case "rt.continue": {
      if (!rtStep(g) || g.rt.stage !== "revealed") fail("Reveal the banished player first.");
      const p = g.rt.banishedId ? find(g, g.rt.banishedId) : undefined;
      if (p?.role === "traitor" && g.settings.recruitment && aliveTraitors(g).length > 0) g.recruitNext = true;
      if (checkWin(g)) {
        narration = winLine(g);
        break;
      }
      // The next player the vote sent out, then any tie for the last seat, then the table is over.
      if (g.rt.banishedIds.length) {
        narration = banishNext(g);
        break;
      }
      if (g.rt.pending.length) {
        narration = openPending(g, rng);
        break;
      }
      // The table is over: the Dagger expires and the round's teams break up.
      g.players.forEach((x) => (x.dagger = false));
      g.teams = [];
      g.missionWinner = null;
      g.missionSecond = null;
      g.trivia = null;
      g.charades = null;
      g.tune = null;
      g.timer = null;
      const left = alive(g).length;
      if (g.inFireLoop) {
        openFire(g, rng);
        narration = LINES.fire();
      } else if (g.round >= g.settings.rounds) {
        g.log.push({ r: g.round, t: `Round ${g.round} was the last. The Fire of Truth is lit.` });
        openFire(g, rng);
        narration = LINES.fire();
      } else if (left <= g.settings.endgameAt) {
        g.log.push({ r: g.round, t: `${left} players remain. The Fire of Truth is lit.` });
        openFire(g, rng);
        narration = LINES.fire();
      } else {
        g.step = "night";
        narration = LINES.night();
      }
      break;
    }
    case "night.seal":
      requirePlay(g);
      if (g.step !== "night") fail("It isn't night.");
      if (!a.force) {
        const missing = alive(g).filter((p) => !subs.night[p.id]);
        if (missing.length) fail(`${missing.length} still choosing: ${listNames(missing.map((p) => p.name))}.`);
      }
      sealNight(g, subs, rng);
      break;
    case "breakfast.reveal": {
      requirePlay(g);
      const n = g.lastNight!;
      if (g.step !== "breakfast" || g.breakfastRevealed >= breakfastSteps(n)) fail("Breakfast has already been served.");
      // One victim per tap, in night order; a night nobody died takes a single tap.
      g.breakfastRevealed += 1;
      const done = g.breakfastRevealed >= breakfastSteps(n);
      const shown = n.murdered.slice(0, g.breakfastRevealed);
      const victim = n.murdered.length ? find(g, n.murdered[g.breakfastRevealed - 1]) : null;
      if (victim && victim.status === "alive") {
        victim.status = "murdered";
        victim.out = { r: n.round, how: "murdered" };
      }
      if (g.offer?.status === "pending" && find(g, g.offer.target)?.status !== "alive") g.offer.status = "lapsed";
      if (victim) g.log.push({ r: n.round, t: `Murdered: ${victim.name}.` });
      else if (n.saved.length) g.log.push({ r: n.round, t: LINES.saved() });
      else if (n.recruit) g.log.push({ r: n.round, t: "No murder. The Traitors tried to recruit." });
      // Every name on the TV so far. A Shield that blocked one of the murders is announced with the
      // last reveal, never its holder.
      narration = shown.length
        ? LINES.murder(listNames(shown.map((id) => nm(g, id))), shown.length > 1) + (done && n.saved.length ? " A Shield held." : "")
        : n.saved.length ? LINES.saved() : n.recruit ? LINES.recruit() : LINES.quiet();
      break;
    }
    case "breakfast.continue":
      requirePlay(g);
      if (g.step !== "breakfast" || g.breakfastRevealed < breakfastSteps(g.lastNight)) fail("Reveal breakfast first.");
      if (checkWin(g)) {
        narration = winLine(g);
        break;
      }
      if (alive(g).length <= g.settings.endgameAt) {
        g.log.push({ r: g.round, t: `${alive(g).length} players remain. The Fire of Truth is lit.` });
        openFire(g, rng);
        narration = LINES.fire();
      } else g.step = "mission";
      break;
    case "fire.verdict": {
      requirePlay(g);
      if (g.step !== "fire") fail("The Fire of Truth isn't lit.");
      const ids = alive(g).map((p) => p.id);
      const missing = ids.filter((id) => !subs.fire[id]).length;
      if (missing) {
        if (!a.force) fail(`${missing} still need to vote.`);
        if (a.absentCountAs !== "end" && a.absentCountAs !== "banish")
          fail(`Choose how to count the ${missing} who didn't vote: end the game, or banish again.`);
      }
      // Nobody is dropped: an absent voter counts as whatever the host chose.
      const votes = ids.map((id) => subs.fire[id] ?? a.absentCountAs!);
      const banishN = votes.filter((v) => v === "banish").length;
      const endN = ids.length - banishN;
      if (missing) g.log.push({ r: g.round, t: `Fire of Truth: ${missing} didn't vote, counted as "${a.absentCountAs === "end" ? "end the game" : "banish again"}".` });
      // A majority to end ends it, whoever is left. A tie keeps banishing.
      if (endN > banishN) {
        g.log.push({ r: g.round, t: `Fire of Truth: ${endN} of ${ids.length} voted to end the game.` });
        finish(g, aliveTraitors(g).length ? "traitors" : "faithful");
        narration = winLine(g);
        break;
      }
      g.fireMsg = `${banishN} of ${ids.length} voted to banish again.`;
      g.log.push({ r: g.round, t: `Fire of Truth: ${g.fireMsg}` });
      g.inFireLoop = true;
      g.step = "roundtable";
      g.rt = freshRt(rng, 1);
      break;
    }
    default:
      fail("Unknown action.");
  }
  g.rev = (g.rev ?? 0) + 1;
  return { state: g, narration };
}

function toLots(g: GameState, tie: string[]) {
  g.rt.tie = tie;
  g.rt.order = [];
  g.rt.shown = 0;
  g.rt.stage = "lots";
}

/**
 * Who a vote sends out. Sorted by votes, `slots` seats: everyone strictly above the last seat's
 * vote count is out. If the players level at that count fit the seats left, they're out too;
 * if they don't, they are `tied` and a revote (or lots) settles the seats left.
 */
export function decideBanished(cands: string[], tally: Record<string, number>, slots: number, rng: Rng): { clear: string[]; tied: string[] } {
  const v = (id: string) => tally[id] ?? 0;
  const sorted = shuffle(cands, rng).sort((a, b) => v(b) - v(a));
  if (sorted.length <= slots) return { clear: sorted, tied: [] };
  const line = v(sorted[slots - 1]);
  const above = sorted.filter((id) => v(id) > line);
  const level = sorted.filter((id) => v(id) === line);
  if (above.length + level.length <= slots) return { clear: [...above, ...level], tied: [] };
  return { clear: above, tied: level };
}

/** Queues the clear banishments and holds the tie for later. Returns the narration. */
function settleVote(g: GameState, clear: string[], tied: string[], rng: Rng): string | undefined {
  g.rt.tie = [];
  g.rt.order = [];
  g.rt.shown = 0;
  g.rt.banishedIds = clear;
  g.rt.pending = tied;
  if (tied.length) {
    g.rt.tieRounds += 1;
    g.rt.slots -= clear.length;
  }
  if (clear.length) return banishNext(g);
  if (tied.length) return openPending(g, rng);
  // Nobody received a vote: nothing to do but end the table.
  g.rt.stage = "revealed";
  return undefined;
}

/** The tie held back from the vote: a revote between them, or lots on a second tie or when nobody can vote. */
function openPending(g: GameState, rng: Rng): string | undefined {
  const tie = g.rt.pending.filter((id) => find(g, id)?.status === "alive");
  g.rt.pending = [];
  if (tie.length <= g.rt.slots) {
    g.rt.banishedIds = tie;
    return tie.length ? banishNext(g) : undefined;
  }
  const names = listNames(tie.map((id) => nm(g, id)));
  const voters = alive(g).filter((p) => !tie.includes(p.id));
  if (g.rt.tieRounds >= 2 || !voters.length) {
    toLots(g, tie);
    g.log.push({ r: g.round, t: `Tie between ${names}. Lots will be drawn.` });
    return undefined;
  }
  g.rt.tie = tie;
  g.rt.voteId = newId(rng);
  g.rt.order = [];
  g.rt.shown = 0;
  g.rt.stage = "voting";
  g.log.push({ r: g.round, t: `Tie between ${names}. Re-vote.` });
  return undefined;
}

/** The next queued player takes the floor: name on the TV, allegiance still sealed. */
/** Marks a player as gone from the game and takes them out of every list the Round Table and teams keep. */
export function scrubLeft(g: GameState, id: string) {
  const p = find(g, id);
  if (!p) return;
  p.status = "left";
  p.shield = false;
  p.dagger = false;
  if (g.offer?.status === "pending" && g.offer.target === id) g.offer.status = "lapsed";
  g.teams = g.teams.map((t) => ({ ...t, members: t.members.filter((m) => m !== id) }));
  g.rt.tie = g.rt.tie.filter((m) => m !== id);
  g.rt.pending = g.rt.pending.filter((m) => m !== id);
  g.rt.banishedIds = g.rt.banishedIds.filter((m) => m !== id);
}

/**
 * After a sign-out, a tie waiting on lots or a revote may have fewer players left in it than seats.
 * Then there is nothing left to decide: the rest are banished outright, or the table has nobody
 * left to send out and the host's Continue ends it.
 */
function settleTableAfterLeft(g: GameState): string | undefined {
  if (!rtStep(g)) return undefined;
  const revote = g.rt.stage === "voting" && g.rt.tieRounds > 0;
  if (!(g.rt.stage === "lots" || revote) || g.rt.tie.length > g.rt.slots) return undefined;
  g.rt.banishedIds.push(...g.rt.tie);
  g.rt.tie = [];
  g.rt.pending = [];
  if (g.rt.banishedIds.length) return banishNext(g);
  g.rt.stage = "revealed";
  g.rt.banishedId = null;
  return undefined;
}

function banishNext(g: GameState): string {
  return banish(g, g.rt.banishedIds.shift()!);
}

function banish(g: GameState, id: string): string {
  const p = find(g, id)!;
  p.status = "banished";
  p.out = { r: g.round, how: "banished" };
  p.shield = false;
  g.rt.banishedId = id;
  g.rt.stage = "banished";
  g.rt.count += 1;
  if (g.offer?.status === "pending" && g.offer.target === id) g.offer.status = "lapsed";
  return LINES.banish(p.name);
}

function sealNight(g: GameState, subs: Subs, rng: Rng) {
  // 1. Settle a recruitment letter answered tonight.
  if (g.offer?.status === "pending" && subs.offerResp?.target === g.offer.target) {
    const p = find(g, g.offer.target);
    g.offer.status = subs.offerResp.accepted ? "accepted" : "declined";
    if (p && subs.offerResp.accepted && p.status === "alive") {
      p.role = "traitor";
      p.recruited = g.round;
      g.log.push({ r: g.round, t: `${p.name} accepted the Traitors' offer.`, secret: true });
    } else if (p) g.log.push({ r: g.round, t: `${p.name} declined the Traitors' offer.`, secret: true });
  }
  const tNow = aliveTraitors(g).map((p) => p.id);
  const faith = new Set(aliveFaithful(g).map((p) => p.id));
  const sub = (id: string): NightSub | undefined => subs.night[id];

  let mode: "murder" | "recruit" = "murder";
  if (g.recruitNext) {
    const modes = tNow.map((id) => sub(id)?.mode).filter((m) => m === "murder" || m === "recruit");
    const rec = modes.filter((m) => m === "recruit").length;
    if (rec > modes.length - rec) mode = "recruit";
  }
  const night = { round: g.round, murdered: [] as string[], saved: [] as string[], recruit: false };
  const rank = (counts: Record<string, number>) =>
    shuffle(Object.keys(counts), rng).sort((a, b) => counts[b] - counts[a]);

  if (mode === "recruit") {
    const c: Record<string, number> = {};
    tNow.forEach((id) => {
      const s = sub(id);
      if (s?.mode === "recruit" && s.picks[0] && faith.has(s.picks[0])) c[s.picks[0]] = (c[s.picks[0]] || 0) + 1;
    });
    const r = rank(c);
    if (r.length) {
      g.offer = { target: r[0], status: "pending", round: g.round };
      night.recruit = true;
      g.log.push({ r: g.round, t: `The Traitors sent ${nm(g, r[0])} a letter.`, secret: true });
    } else mode = "murder";
  }
  if (mode === "murder") {
    const c: Record<string, number> = {};
    tNow.forEach((id) => {
      const s = sub(id);
      if (s?.mode === "murder") s.picks.forEach((t) => faith.has(t) && (c[t] = (c[t] || 0) + 1));
    });
    // The full count: the Traitors' ranked picks first, then random Faithful for any seat left.
    // A Shield holder is never drawn at random; with no unshielded Faithful left, the seat stays empty.
    const targets = rank(c).slice(0, g.settings.murders);
    if (tNow.length && targets.length < g.settings.murders) {
      const rest = shuffle([...faith].filter((id) => !targets.includes(id) && !find(g, id)!.shield), rng);
      targets.push(...rest.slice(0, g.settings.murders - targets.length));
    }
    for (const id of targets) (find(g, id)!.shield ? night.saved : night.murdered).push(id);
  }
  for (const p of alive(g)) {
    const s = sub(p.id);
    if (s?.mode === "suspect" && s.picks[0]) g.suspectTotals[s.picks[0]] = (g.suspectTotals[s.picks[0]] || 0) + 1;
    if (tNow.includes(p.id) && s?.note) g.traitorNotes.push({ r: g.round, from: p.id, text: s.note });
  }
  g.players.forEach((p) => (p.shield = false));
  g.issued = { shield: 0, dagger: 0 };
  g.recruitNext = false;
  g.lastNight = night;
  g.breakfastRevealed = 0;
  g.round += 1;
  g.step = "breakfast";
  assignSide(g, rng);
}

/* ---------------- player actions ---------------- */

export type PlayerWrite =
  | { kind: "seen" }
  | { kind: "night"; sub: NightSub }
  | { kind: "offer"; accepted: boolean }
  | { kind: "vote"; target: string }
  | { kind: "fire"; choice: "end" | "banish" }
  | { kind: "chat"; msg: ChatMsg }
  | { kind: "note"; msg: ChatMsg }
  | { kind: "ghost"; picks: string[] }
  | { kind: "trivia"; qid: string; answer: TriviaAnswer };

/** The question on screen (open or showing results), whose raw answers the service loads. */
export function shownTriviaQuestion(g: GameState) {
  if (g.phase !== "play" || g.step !== "mission" || (g.trivia?.status !== "question" && g.trivia?.status !== "results")) return null;
  return g.trivia.questions[g.trivia.index] ?? null;
}

/** The open trivia question, if a phone may answer one right now. */
export function openTriviaQuestion(g: GameState) {
  if (g.phase !== "play" || g.step !== "mission" || g.trivia?.status !== "question") return null;
  return g.trivia.questions[g.trivia.index] ?? null;
}

const cleanText = (s: unknown, max: number) =>
  String(s ?? "").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim().slice(0, max);

export function validatePlayer(g: GameState, subs: Subs, pid: string, a: PlayerAction, now = Date.now()): PlayerWrite {
  const me = find(g, pid);
  if (!me || me.status === "left") fail("You're not in this game.");
  const isAlive = me!.status === "alive";
  switch (a.type) {
    case "seen":
      if (g.phase === "lobby") fail("Roles aren't dealt yet.");
      return { kind: "seen" };
    case "offer":
      if (!pendingOfferFor(g, subs, pid)) fail("There's no letter for you.");
      return { kind: "offer", accepted: !!a.accept };
    case "night": {
      if (g.phase !== "play" || g.step !== "night") fail("It isn't night.");
      if (!isAlive) fail("Ghosts don't get a vote at night.");
      if (pendingOfferFor(g, subs, pid)) fail("Open your letter first.");
      const traitor = isEffectiveTraitor(g, subs, pid);
      const targets = new Set(nightTargets(g, subs, pid).map((p) => p.id));
      const picks = [...new Set((a.picks || []).map(String))];
      if (!picks.every((id) => targets.has(id))) fail("That choice isn't allowed.");
      const note = cleanText(a.note, 240);
      if (!traitor) {
        if (a.mode !== "suspect" || picks.length !== 1) fail("Choose one person you suspect.");
        return { kind: "night", sub: { mode: "suspect", picks, note } };
      }
      if (a.mode === "recruit") {
        if (!g.recruitNext) fail("Recruitment isn't open tonight.");
        if (picks.length !== 1) fail("Choose one person to recruit.");
        return { kind: "night", sub: { mode: "recruit", picks, note } };
      }
      if (a.mode !== "murder") fail("Choose who to murder.");
      const shielded = picks.map((id) => find(g, id)!).find((p) => p.shield);
      if (shielded) fail(`${shielded.name} has a Shield tonight.`);
      const need = murderCount(g, subs, pid);
      if (picks.length !== need) fail(`Choose ${need}.`);
      return { kind: "night", sub: { mode: "murder", picks, note } };
    }
    case "vote": {
      if (!rtStep(g) || g.rt.stage !== "voting") fail("Voting isn't open.");
      if (!isAlive) fail("Ghosts don't vote.");
      if (g.rt.tie.includes(pid)) fail("You're in the tie, so you sit this vote out.");
      const target = String(a.target);
      if (target === pid || !voteCandidates(g).some((p) => p.id === target)) fail("You can't vote for that player.");
      return { kind: "vote", target };
    }
    case "fire":
      if (g.phase !== "play" || g.step !== "fire") fail("The Fire of Truth isn't lit.");
      if (!isAlive) fail("Ghosts don't vote.");
      if (a.choice !== "end" && a.choice !== "banish") fail("Choose end or banish.");
      return { kind: "fire", choice: a.choice };
    case "note": {
      // One action and one set of messages for every phone, so nothing tells a Faithful's notepad
      // from the Traitors' thread. The server routes it by the writer's role.
      if (g.phase !== "play" || !isAlive) fail("Notes are closed right now.");
      const text = cleanText(a.text, 280);
      if (!text) fail("Write something first.");
      const msg = { from: pid, text, ts: now };
      return isEffectiveTraitor(g, subs, pid) ? { kind: "chat", msg } : { kind: "note", msg };
    }
    case "ghost": {
      if (g.phase !== "play" || isAlive) fail("Only ghosts make predictions.");
      const ids = new Set(g.players.map((p) => p.id));
      const picks = [...new Set((a.picks || []).map(String))].filter((id) => ids.has(id) && id !== pid).slice(0, 5);
      return { kind: "ghost", picks };
    }
    case "trivia.answer": {
      const q = openTriviaQuestion(g);
      if (!q || q.id !== a.qid) fail("That question is closed.");
      if (!isAlive) fail("Ghosts referee; they don't play.");
      const ms = Math.max(0, now - g.trivia!.startedAt);
      if (ms > TRIVIA_SECONDS * 1000 + TRIVIA_GRACE_MS) fail("Time's up for this question.");
      const choice = Number(a.choice);
      if (!Number.isInteger(choice) || choice < 0 || choice > 3) fail("Choose one of the four answers.");
      if (subs.trivia[q!.id]?.[pid]) fail("You've already answered this one.");
      return { kind: "trivia", qid: q!.id, answer: { choice, ms } };
    }
    default:
      return fail("Unknown action.");
  }
}
