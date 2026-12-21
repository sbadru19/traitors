import type { TriviaQuestion } from "./trivia";

export type Role = "faithful" | "traitor";
/** "left": the host signed this guest out and removed them. Gone from every roster, never alive. */
export type Status = "alive" | "murdered" | "banished" | "left";
/** "welcome": roles dealt, round 1 not begun; the TV walks the room through the night. */
export type Phase = "lobby" | "reveal" | "welcome" | "play" | "over";
export type Step = "breakfast" | "mission" | "roundtable" | "night" | "fire";

export interface Player {
  id: string;
  name: string;
  code: string;
  role: Role;
  status: Status;
  shield: boolean;
  dagger: boolean;
  out: { r: number; how: "murdered" | "banished" | "sticker" } | null;
  recruited: number | null;
  /** Bumped when the host signs this guest out or regenerates their code; older cookies stop working. */
  sess?: number;
  /** True for a guest who signed up at the door by name, rather than one the host listed. */
  self?: true;
}

export interface Settings {
  traitors: number;
  murders: number;
  endgameAt: number;
  recruitment: boolean;
  discussion: number;
  /** Banishments per Round Table, all from one vote (the Fire of Truth loop always does one). */
  banishments: number;
  /** The Fire of Truth opens after this round's Round Table. Missing on older games; read it as the default. */
  rounds: number;
  /** The missions on offer, by id, in the order the host listed them. At least one. */
  missions: string[];
  /** Murder in Plain Sight by round: index 0 is round 2's side mission, index 1 round 3's. "" means none that round. */
  sideMissions: string[];
  /** Who watches for the side missions and tells the host. Empty means the host watches. */
  watcher: string;
  /** The trivia categories the Trivia Sprint draws from. Empty means every category. */
  triviaCategories: string[];
  /** The game's name, on the TV and the join page. */
  title: string;
  /** A Spotify playlist for Name That Tune. Empty means the house playlist. */
  playlistUrl: string;
  /**
   * Guests sign themselves in: they scan the TV's code and type their name, until the host closes
   * sign-ups or deals. Off, the host lists the names and every guest gets a code. Missing on older games.
   */
  selfJoin: boolean;
}

export const TEAM_NAMES = ["Oak", "Ash", "Elm", "Yew", "Birch", "Rowan", "Hazel", "Alder"] as const;
/** Charades Relay and Heads Up teams are castle rooms. */
export const CHARADES_TEAM_NAMES = ["Tower", "Dungeon", "Chapel", "Gatehouse", "Armory", "Great Hall", "Cellar", "Library"] as const;

/** The team names a mission deals. Flip Cup, and anything else, keeps the trees. */
export function teamNamesFor(missionId: string | null): readonly string[] {
  if (missionId === "charades" || missionId === "headsup") return CHARADES_TEAM_NAMES;
  return TEAM_NAMES;
}

export interface Team {
  name: string;
  members: string[];
}

export interface TriviaAnswer {
  choice: number;
  /** Milliseconds after the question opened. */
  ms: number;
}

export interface TriviaState {
  /** Fresh per sprint, so a second sprint never reads the first one's answers. */
  runId: string;
  /** This sprint's ten questions, drawn from the game's categories when it started. */
  questions: TriviaQuestion[];
  status: "idle" | "question" | "results" | "done";
  index: number;
  startedAt: number;
  /** Closed questions only. Open-question answers live in Subs. */
  answers: Record<string, Record<string, TriviaAnswer>>;
  scores: Record<string, number>;
  awarded: boolean;
}

/**
 * The Charades Relay, played as reverse charades: one title on the TV, the team's guesser facing away.
 * The deck and the piles never leave the host view; phones never see a title at all.
 */
export interface CharadesState {
  /** Which relay this is. Missing means the Charades Relay; "headsup" is Heads Up, on the same engine. */
  mission?: "headsup";
  /** "idle" is reserved for a relay set up but not started; nothing produces it yet. */
  status: "idle" | "rules" | "ready" | "turn" | "between" | "tiebreak" | "done";
  /** Team names in play order. During a tiebreak, only the tied teams. */
  order: string[];
  turnIndex: number;
  /** Titles nobody has seen yet, in draw order. */
  deck: string[];
  current: string | null;
  /** Titles a team has seen without guessing (passed, or on screen when time ran out). Only that team gets them again. */
  pile: Record<string, string[]>;
  scores: Record<string, number>;
  seconds: number;
  /** When the running turn's clock runs out. Null outside a turn, and while the turn is paused. */
  endsAt: number | null;
  /** Time left on a paused turn. Null or missing when the clock isn't paused. */
  pausedMs?: number | null;
  /** Teams in the tiebreak; empty until a tie for first. */
  tied: string[];
  winner: string | null;
}

/**
 * Name That Tune, a room mission: the host plays a song, and the first of the names up
 * to shout it scores. The whole draw is made at the start; each group is one song, in order.
 */
export interface TuneState {
  status: "running" | "done";
  /** Every song's names up, in play order: four cycles, each a fresh shuffle of the alive players. */
  groups: string[][];
  /** The cycle (1 to 4) of each group. */
  cycles: number[];
  /** One per song played so far: who got it, or null for nobody. */
  results: (string | null)[];
  /** The last song's result is on the TV; the next names wait for the host's Next song. */
  resultUp: boolean;
  /** Who the awards gave Shields to. Host only. */
  shields: string[];
}

/** One revealed Round Table vote: voter, target, weight (2 for the Dagger). */
export type VoteEntry = [string, string, number];

export interface RoundTable {
  voteId: string;
  /** "lots": nobody can break the tie by voting, so the host draws lots among `tie`. */
  stage: "discuss" | "voting" | "revealing" | "lots" | "banished" | "revealed";
  tie: string[];
  tieRounds: number;
  order: VoteEntry[];
  shown: number;
  /** The banished player on the TV right now. */
  banishedId: string | null;
  /** Decided by the vote, waiting their turn on the TV, first in line first. */
  banishedIds: string[];
  /** Seats the vote now open (or the lots now drawn) fills: the table's banishments, less any already decided. */
  slots: number;
  /** Players tied for the last seat(s), settled by a revote or lots once the queue is empty. */
  pending: string[];
  /** Banishments this table so far. */
  count: number;
}

export interface NightResult {
  round: number;
  murdered: string[];
  saved: string[];
  recruit: boolean;
}

/** The host's countdown, shown on the TV. Running: endsAt is set. Paused: remainingMs is what's left. */
export interface Timer {
  running: boolean;
  endsAt: number | null;
  remainingMs: number;
}

export interface SideState {
  round: number;
  assignee: string;
  used: boolean;
}

export interface GameState {
  /** The game's slug: its URL and its storage prefix. */
  id: string;
  /** The six-digit host PIN. Typed at /<slug>/host to sign a device in as host. Host view only. */
  hostPin: string;
  phase: Phase;
  settings: Settings;
  players: Player[];
  round: number;
  step: Step;
  missionId: string | null;
  usedMissions: string[];
  rt: RoundTable;
  inFireLoop: boolean;
  fireId: string;
  fireMsg: string | null;
  lastNight: NightResult | null;
  /**
   * Breakfast reveals made so far: one per victim, in `lastNight.murdered` order, or a single one
   * for a night nobody died. Breakfast can end once every reveal is made.
   */
  breakfastRevealed: number;
  offer: { target: string; status: "pending" | "accepted" | "declined" | "lapsed"; round: number } | null;
  recruitNext: boolean;
  winner: "faithful" | "traitors" | null;
  suspectTotals: Record<string, number>;
  traitorNotes: { r: number; from: string; text: string }[];
  log: { r: number; t: string; secret?: boolean }[];
  /** This round's teams; cleared at night. */
  teams: Team[];
  missionWinner: string | null;
  /** The runner-up team of a team mission. Missing on older games. */
  missionSecond?: string | null;
  /** Shields and Daggers handed out this round. Shields are uncapped; one Dagger at a time. */
  issued: { shield: number; dagger: number };
  trivia: TriviaState | null;
  /**
   * Murder in Plain Sight: this round's side mission and the one Traitor who has it. Set when a
   * round with a side mission reaches breakfast; `used` once the host has called its murder.
   */
  side: SideState | null;
  /** Guests the host signed out in the lobby, kept so the host can bring them back before the deal. */
  removed?: Player[];
  /** Missing on games saved before the Charades Relay existed; read it as null. */
  charades?: CharadesState | null;
  /** Missing on games saved before the timer existed; read it as null. */
  timer?: Timer | null;
  /** Missing on games saved before Name That Tune existed; read it as null. */
  tune?: TuneState | null;
  /** Host-action revision. Two host devices compare it so a stale screen can't act twice. */
  rev?: number;
  /** Server ms when the host created this game. */
  createdAt?: number;
  /**
   * The name the host typed in the wizard, for the site's own game log. No view carries it.
   * Missing on games created before the wizard asked.
   */
  hostName?: string;
  /** For the game log: when this run first left the lobby, and first reached its end. */
  startedAt?: number;
  finishedAt?: number;
  /** For the game log: the most players this run has had at once. */
  peakPlayers?: number;
  /**
   * How many host snapshots sit in the undo history, and the action type the next undo reverts.
   * Kept in the state so the host view needs no extra read. Missing means nothing to undo.
   */
  undo?: { depth: number; last: string | null };
}

export interface NightSub {
  mode: "murder" | "recruit" | "suspect";
  picks: string[];
  note: string;
}

export interface ChatMsg {
  from: string;
  text: string;
  ts: number;
}

/** Everything players submit lives outside GameState so concurrent submissions never collide. */
export interface Subs {
  seen: Record<string, true>;
  joined: Record<string, true>;
  night: Record<string, NightSub>;
  offerResp: { target: string; accepted: boolean } | null;
  votes: Record<string, string>;
  fire: Record<string, "end" | "banish">;
  chat: ChatMsg[];
  /** Private notepads, keyed by player id. Loaded only for the phone asking, never for the host or TV. */
  notes: Record<string, ChatMsg[]>;
  ghost: Record<string, string[]>;
  /** Answers to the open trivia question only, keyed by question id then player id. */
  trivia: Record<string, Record<string, TriviaAnswer>>;
}

export const emptySubs = (): Subs => ({
  seen: {},
  joined: {},
  night: {},
  offerResp: null,
  votes: {},
  fire: {},
  chat: [],
  notes: {},
  ghost: {},
  trivia: {},
});

export type HostAction =
  /** Start over under the same slug and links: handled by the service, never by `applyHost`. */
  | { type: "game.new"; names: string[] }
  /** Close the game for good: handled by the service, never by `applyHost`. */
  | { type: "game.end" }
  | { type: "roster.set"; names: string[] }
  /** One more name on the list, with a code of its own. For a guest who can't sign up at the door. */
  | { type: "roster.add"; name: string }
  | { type: "roster.rename"; pid: string; name: string }
  | { type: "player.regenerateCode"; pid: string }
  | { type: "pin.set"; pin: string }
  | { type: "player.signOut"; pid: string }
  | { type: "player.restore"; pid: string }
  | { type: "settings.set"; settings: Partial<Settings> }
  | { type: "deal" }
  | { type: "start" }
  | { type: "begin" }
  | { type: "mission.pick"; id: string }
  | { type: "token.give"; kind: "shield" | "dagger"; pid: string }
  | { type: "token.take"; kind: "shield" | "dagger"; pid: string }
  | { type: "teams.deal"; count?: number }
  | { type: "mission.rank"; first: string; second: string }
  | { type: "trivia.start" }
  | { type: "trivia.next" }
  | { type: "trivia.advance" }
  | { type: "trivia.finish" }
  | { type: "tune.start" }
  | { type: "tune.score"; pid: string | null }
  | { type: "tune.next" }
  | { type: "tune.undo" }
  | { type: "tune.end" }
  | { type: "sticker.murder"; pid: string }
  | { type: "charades.start"; seconds?: number }
  | { type: "charades.begin" }
  | { type: "charades.go" }
  | { type: "charades.pause" }
  | { type: "charades.resume" }
  | { type: "charades.got" }
  | { type: "charades.pass" }
  | { type: "charades.endTurn" }
  | { type: "charades.nextTeam" }
  | { type: "charades.finish" }
  | { type: "game.rematch" }
  | { type: "timer.set"; seconds: number }
  | { type: "timer.toggle" }
  | { type: "goto.roundtable" }
  | { type: "rt.openVoting" }
  | { type: "rt.closeVoting"; force?: boolean }
  | { type: "rt.revealNext" }
  | { type: "rt.revealAll" }
  | { type: "rt.banish" }
  | { type: "rt.drawLots" }
  | { type: "rt.revealRole" }
  | { type: "rt.continue" }
  | { type: "night.seal"; force?: boolean }
  | { type: "breakfast.reveal" }
  | { type: "breakfast.continue" }
  | { type: "fire.verdict"; force?: boolean; absentCountAs?: "end" | "banish" }
  | { type: "undo" };

export type PlayerAction =
  | { type: "seen" }
  | { type: "night"; mode: "murder" | "recruit" | "suspect"; picks: string[]; note?: string }
  | { type: "offer"; accept: boolean }
  | { type: "vote"; target: string }
  | { type: "fire"; choice: "end" | "banish" }
  | { type: "note"; text: string }
  | { type: "ghost"; picks: string[] }
  | { type: "trivia.answer"; qid: string; choice: number };
