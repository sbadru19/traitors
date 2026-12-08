/**
 * Views decide what each screen may know. Roles never leave the server except:
 * a player's own role, fellow Traitors for a Traitor, roles of banished or
 * murdered players, and everyone's role once the game is over. Shield and
 * Dagger holders are known only to the holder and the host.
 */
import { nextMurderLabel, playlistFor, songCue } from "./content";
import {
  alive, aliveTraitors, breakfastSteps, eligibleVoters, find, isEffectiveTraitor, liveSide, murderCount, nightTargets,
  pendingOfferFor, tallyShown, TUNE_CYCLES, tunePoints, tuneRunning, tuneScores, voteCandidates,
} from "./engine";
import { AWARDS_OUT, DEAL, eulogy, sendoff, MISSION_INTRO, MISSION_LINES, OPENERS, pick, TUNE_CLOSE, WELCOME, WELCOME_SIGNED_UP, withCounts } from "./script";
import { missionsFor, relayFor } from "./packs";
import { TRIVIA_SECONDS } from "./trivia";
import type { CharadesState, GameState, Player, Role, Subs, TriviaAnswer } from "./types";

export interface PublicPlayer {
  id: string;
  name: string;
  status: Player["status"];
  out: Player["out"];
  role: Role | null;
}

function publicRole(g: GameState, p: Player): Role | null {
  if (g.phase === "over") return p.role;
  // Not until the host taps "Reveal allegiance": the TV reveal is the moment.
  if (p.status === "banished") return g.rt.banishedId === p.id && g.rt.stage === "banished" ? null : p.role;
  // Night murders only ever hit Faithful. A sticker murder shows the real role, in case the host picked wrong.
  if (p.status === "murdered") return p.out?.how === "sticker" ? p.role : "faithful";
  return null;
}
const pub = (g: GameState, p: Player): PublicPlayer => ({
  id: p.id, name: p.name, status: p.status, out: p.out, role: publicRole(g, p),
});
const nameOf = (g: GameState, id: string) => find(g, id)?.name ?? "";
/** Everyone still on the guest list. A guest the host signed out is on no roster anywhere. */
const listed = (g: GameState) => g.players.filter((p) => p.status !== "left");

/** One word for what the screens should show right now. */
export function stageOf(g: GameState): string {
  if (g.phase !== "play") return g.phase;
  if (g.step === "roundtable") return `roundtable.${g.rt.stage}`;
  if (g.step === "mission" && g.trivia && g.trivia.status !== "done") return "trivia";
  if (g.step === "mission" && g.charades) return "charades";
  if (tuneRunning(g)) return "tune";
  return g.step;
}

function triviaAnswersNow(g: GameState, subs: Subs): Record<string, TriviaAnswer> {
  const t = g.trivia!;
  const q = t.questions[t.index];
  if (!q) return {};
  return (t.status === "question" ? subs.trivia[q.id] : t.answers[q.id]) ?? {};
}
const countChoices = (answers: Record<string, TriviaAnswer>) => {
  const c = [0, 0, 0, 0];
  for (const a of Object.values(answers)) if (a.choice >= 0 && a.choice < 4) c[a.choice]++;
  return c;
};

function triviaHost(g: GameState, subs: Subs) {
  const t = g.trivia;
  if (!t) return null;
  const questions = t.questions;
  const q = questions[t.index] ?? { id: "", q: "", answers: ["", "", "", ""], correct: 0 };
  const open = t.status === "question";
  const now = triviaAnswersNow(g, subs);
  return {
    status: t.status, index: t.index, total: questions.length, awarded: t.awarded,
    /** Host only: the whole sprint, answers included, for the host's reference and the rehearsal scripts. */
    questions: questions.map((x) => ({ id: x.id, q: x.q, answers: x.answers, correct: x.correct })),
    startedAt: t.startedAt, deadline: t.startedAt + TRIVIA_SECONDS * 1000,
    question: { id: q.id, q: q.q, answers: q.answers },
    correct: open ? null : q.correct,
    answered: Object.keys(now).length,
    counts: countChoices(now),
    perQuestion: questions.filter((x) => t.answers[x.id]).map((x) => {
      const counts = countChoices(t.answers[x.id]);
      return { id: x.id, counts, correct: x.correct, right: counts[x.correct] };
    }),
    /** Every alive player who has answered at least once, best first. */
    scoreboard: alive(g)
      .filter((p) => now[p.id] || Object.values(t.answers).some((a) => a[p.id]))
      .map((p) => ({ id: p.id, name: p.name, score: t.scores[p.id] ?? 0 }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)),
  };
}

/**
 * Name That Tune as the host sees it: the song up now, its cue, every alive player's points, and
 * who the awards Shielded. Only during the Mission.
 */
function tuneHost(g: GameState) {
  const t = g.tune;
  if (!t || g.phase !== "play" || g.step !== "mission") return null;
  const i = t.results.length;
  const scores = tuneScores(t);
  const last = i > 0 ? { song: i, id: t.results[i - 1], name: t.results[i - 1] ? nameOf(g, t.results[i - 1]!) : null } : null;
  const result =
    t.status === "running" && t.resultUp && last
      ? { song: last.song, id: last.id, name: last.name, points: last.id ? tunePoints(t.cycles[i - 1]) : 0, final: i >= t.groups.length }
      : null;
  return {
    status: t.status,
    /** The song just scored, on the TV until the host taps Next song. `final` once it was the last one. */
    result,
    /** The song up now, from 1. Past the total once every song is played. */
    song: i + 1,
    total: t.groups.length,
    cycle: t.cycles[i] ?? TUNE_CYCLES,
    cycles: TUNE_CYCLES,
    // A guest signed out mid-mission drops off the names up.
    up: (t.groups[i] ?? []).filter((id) => find(g, id)?.status === "alive").map((id) => ({ id, name: nameOf(g, id) })),
    /** Every alive player, most points first, then by name. */
    rows: alive(g)
      .map((p) => ({ id: p.id, name: p.name, score: scores[p.id] ?? 0 }))
      .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name)),
    /** Host only: what to play next. */
    cue: songCue(i, g.settings),
    /** Host only: the playlist to play it from. */
    playlist: playlistFor(g.settings),
    /** Host only: the last song's result, for Undo last song. */
    last,
    /** Host only: who the awards gave Shields to. */
    shields: t.shields.map((id) => ({ id, name: nameOf(g, id) })),
  };
}

function finalReport(g: GameState, subs: Subs) {
  if (g.phase !== "over") return null;
  const everTraitors = g.players.filter((p) => p.role === "traitor").map((p) => p.id);
  const here = new Set(listed(g).map((p) => p.id));
  const ghosts = Object.entries(subs.ghost)
    .filter(([id]) => here.has(id))
    .map(([id, picks]) => ({ id, name: find(g, id)?.name ?? "", hits: picks.filter((x) => everTraitors.includes(x)).length, picks: picks.length }))
    .filter((x) => x.picks > 0)
    .sort((a, b) => b.hits - a.hits || a.picks - b.picks);
  const suspects = Object.entries(g.suspectTotals)
    .filter(([id]) => here.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, n]) => ({ id, name: find(g, id)?.name ?? "", n, traitor: find(g, id)?.role === "traitor" }));
  const winners = g.winner === "traitors" ? aliveTraitors(g) : alive(g).filter((p) => p.role !== "traitor");
  return {
    traitors: listed(g).filter((p) => p.role === "traitor").map((p) => ({ name: p.name, recruited: p.recruited, status: p.status, outRound: p.out?.r ?? null })),
    suspects,
    notes: g.traitorNotes.map((n) => ({ r: n.r, from: find(g, n.from)?.name ?? "", text: n.text })),
    ghosts,
    /** The Traitors' chat, public once the game is over. The last dozen lines. */
    chat: subs.chat.slice(-12).map((m) => ({ from: find(g, m.from)?.name ?? "", text: m.text })),
    winners: winners.map((p) => p.name),
  };
}

/** What the host reads aloud right now. Host only: dossier text never reaches the TV or a phone. */
export interface Script {
  title: string;
  lines: string[];
  cue: string | null;
}
const BEFORE = "Read before you reveal";
const ALOUD = "Read aloud";

function hostScript(g: GameState): Script | null {
  const r = g.round;
  if (g.phase === "over") {
    if (!g.winner) return null;
    return { title: ALOUD, lines: [pick(g.winner === "faithful" ? OPENERS.winFaithful : OPENERS.winTraitors, 0)], cue: null };
  }
  if (g.phase === "lobby") {
    // A room that signed itself up is already in; it hears what the phone is for, not how to get a code.
    const signedUp = g.settings.selfJoin || g.players.some((p) => p.self);
    const lines = WELCOME.map((l) => (signedUp && l.startsWith("How to get in.") ? WELCOME_SIGNED_UP : l));
    return { title: "Read aloud once everyone has joined", lines: lines.map((l) => withCounts(l, g.settings)), cue: "Then tap Deal roles." };
  }
  if (g.phase === "reveal") return { title: ALOUD, lines: DEAL, cue: "Wait until everyone has looked before the last two lines, then tap Start the game." };
  if (g.phase === "welcome")
    return { title: ALOUD, lines: ["The welcome is on the TV. Walk the room through it, then begin round 1."], cue: null };
  if (g.phase !== "play") return null;
  if (g.step === "breakfast") {
    const n = g.lastNight;
    if (!n) return null;
    const shield = n.saved.length > 0;
    const total = n.murdered.length;
    const revealed = g.breakfastRevealed;
    const opener = pick(OPENERS.breakfastBefore, r - 2); // the first breakfast is round 2's, and reads the explainer
    if (!total) {
      if (!revealed) return { title: BEFORE, lines: shield ? [opener, pick(OPENERS.shieldHeld, r)] : [opener], cue: "Then tap Reveal breakfast on the TV." };
      // The other Shield line, so the host doesn't read the same one twice.
      return shield ? { title: ALOUD, lines: [pick(OPENERS.shieldHeld, r + 1)], cue: null } : null;
    }
    // One victim at a time: the eulogy of whoever is on the TV right now.
    if (!revealed) return { title: ALOUD, lines: [opener], cue: `Then reveal ${nextMurderLabel(0, total)}.` };
    const name = nameOf(g, n.murdered[revealed - 1]);
    // Which murder of the game this is, so no eulogy is read twice in a night.
    const earlier = g.players.filter((p) => p.out?.how === "murdered" && !n.murdered.includes(p.id)).length;
    const lines = [eulogy(name, g.fireId, earlier + revealed - 1)];
    if (revealed < total) return { title: ALOUD, lines, cue: `Then reveal ${nextMurderLabel(revealed, total)}.` };
    if (shield) lines.push(pick(OPENERS.shieldHeld, r));
    lines.push(pick(total > 1 ? OPENERS.breakfastAfterPlural : OPENERS.breakfastAfterSingle, r));
    return { title: ALOUD, lines, cue: null };
  }
  if (g.step === "roundtable") {
    const rt = g.rt;
    if (rt.stage === "discuss" && rt.count === 0) {
      const lines = [withCounts(pick(OPENERS.roundTable, r - 1 + rt.count), g.settings)]; // round 1 reads the explainer
      const table = liveSide(g)?.mission.tableLine;
      if (table) lines.push(table);
      return { title: ALOUD, lines, cue: "Start the timer." };
    }
    const p = rt.banishedId ? find(g, rt.banishedId) : null;
    if (!p) return null;
    if (rt.stage === "banished")
      return {
        title: BEFORE,
        lines: [withCounts(pick(OPENERS.banishBefore, rt.count + r - 1), g.settings), sendoff(p.name, g.fireId, g.players.filter((x) => x.out?.how === "banished" && x.id !== p.id).length), pick(OPENERS.banishRevealCue, r)],
        cue: "Then tap Reveal allegiance.",
      };
    if (rt.stage === "revealed")
      return { title: ALOUD, lines: [pick(p.role === "traitor" ? OPENERS.wasTraitorAfter : OPENERS.wasFaithfulAfter, r)], cue: null };
    return null;
  }
  if (g.step === "mission" && g.charades?.status === "rules") return { title: ALOUD, lines: relayFor(g.charades.mission).rules(g.charades.seconds), cue: "Then tap Begin turn." };
  if (g.step === "mission" && g.charades?.status === "ready") {
    const up = g.charades.order[g.charades.turnIndex];
    return { title: ALOUD, lines: [`Team ${up}, get in position. Guesser with their back to the TV. Start the clock when they're set.`], cue: null };
  }
  if (g.step === "mission" && g.missionId) {
    if (g.tune?.status === "done") return { title: ALOUD, lines: [TUNE_CLOSE, AWARDS_OUT], cue: "Then go to the Round Table." };
    const awarded = g.missionWinner || g.trivia?.awarded;
    if (awarded) return { title: ALOUD, lines: [AWARDS_OUT], cue: "Then go to the Round Table." };
    if (g.charades && g.charades.status !== "rules") return null;
    if (g.trivia && g.trivia.status !== "idle") return null;
    if (g.tune) return null;
    const lines = [...MISSION_INTRO, ...(MISSION_LINES[g.missionId] ?? [])];
    const cue =
      g.missionId === "trivia" ? "Then start the Trivia Sprint." : g.missionId === "tune" ? "Then tap Start Name That Tune." : "Then deal the teams and start.";
    return { title: ALOUD, lines, cue };
  }
  if (g.step === "night") return { title: ALOUD, lines: [pick(OPENERS.night, r - 1)], cue: "Seal the night when everyone has locked in." };
  if (g.step === "fire") return { title: ALOUD, lines: [pick(OPENERS.fire, 0)], cue: null };
  return null;
}

/** What the host's Undo button names: the last undoable action. */
const UNDO_LABELS: Record<string, string> = {
  "roster.set": "Save the names", "roster.rename": "Rename", "settings.set": "Change settings",
  deal: "Deal roles", start: "Start the game", begin: "Begin round 1", "mission.pick": "Pick the mission",
  "token.give": "Give a token", "token.take": "Take a token back", "teams.deal": "Deal teams",
  "mission.rank": "Mark first and second",
  "trivia.start": "Start Trivia", "trivia.next": "Close the question", "trivia.advance": "Next question",
  "trivia.finish": "Award Trivia",
  "tune.start": "Start Name That Tune", "tune.score": "Score the song", "tune.next": "Next song", "tune.undo": "Undo last song", "tune.end": "End Name That Tune",
  "charades.start": "Start Charades", "charades.begin": "Begin the turn", "charades.go": "Start the clock",
  "charades.pause": "Pause the clock", "charades.resume": "Resume the clock", "charades.got": "Got it", "charades.pass": "Pass",
  "charades.endTurn": "End the turn", "charades.nextTeam": "Next team", "charades.finish": "Finish Charades",
  "sticker.murder": "Plain sight murder", "goto.roundtable": "Go to the Round Table",
  "rt.openVoting": "Open voting", "rt.closeVoting": "Close voting", "rt.revealNext": "Reveal a vote",
  "rt.revealAll": "Reveal all votes", "rt.banish": "Banish", "rt.drawLots": "Draw lots",
  "rt.revealRole": "Reveal allegiance", "rt.continue": "Continue", "night.seal": "Seal the night",
  "breakfast.reveal": "Reveal a murder", "breakfast.continue": "Leave breakfast", "fire.verdict": "Read the verdict",
};

/** The Undo button's name for an action. A Heads Up relay says Heads Up where Charades would. */
function undoLabel(g: GameState, last: string | null) {
  const label = UNDO_LABELS[last ?? ""] ?? "Last action";
  return g.charades?.mission === "headsup" ? label.replace("Charades", relayFor("headsup").short) : label;
}

/** The host's Murder in Plain Sight card while a side mission is live: the Traitor's card, who has it, what to do now. */
function sideHost(g: GameState) {
  const side = liveSide(g);
  if (!side) return { live: false, used: !!g.side?.used, round: g.round, name: null, text: null, assignee: null, step: null };
  const { mission, assignee } = side;
  const who = nameOf(g, assignee);
  const step =
    g.step === "breakfast"
      ? `${who} has it from now. Nobody else knows. Say nothing until the Round Table.`
      : g.step === "mission"
        ? `${who} is on it now. Say nothing.`
        : mission.hostText;
  return { live: true, used: false, round: g.round, name: mission.name, text: mission.traitorText, assignee: { id: assignee, name: who }, step };
}

/**
 * A Traitor's side-mission card. The assigned Traitor gets the task; every other alive Traitor
 * sees it read-only, with who has it. Faithful phones and ghosts get nothing.
 */
function sideForPhone(g: GameState, me: Player) {
  const side = liveSide(g);
  if (!side || me.status !== "alive" || me.role !== "traitor") return null;
  const mine = side.assignee === me.id;
  const holder = mine ? null : nameOf(g, side.assignee);
  // The other Traitors get the task in the third person and nothing to do.
  const text = mine
    ? side.mission.traitorText
    : side.mission.forOthers(holder!);
  return { mine, round: g.round, text, holder };
}

/** The mission on screen now. */
function missionNow(g: GameState) {
  const m = g.missionId ? missionsFor(g.settings).find((x) => x.id === g.missionId) : null;
  if (!m) return null;
  return { id: m.id, name: m.name, how: m.how, reward: m.reward };
}

export function hostView(g: GameState, subs: Subs) {
  const al = alive(g);
  const rtActive = g.phase === "play" && g.step === "roundtable";
  const voters = rtActive ? eligibleVoters(g).map((p) => p.id) : [];
  const banished = g.rt.banishedId ? find(g, g.rt.banishedId) : null;
  return {
    /** What a host action must echo back as `expectV`. Moves only on host actions, not on guests' taps. */
    rev: `${g.id}:${g.rev ?? 0}`,
    /** The game's slug: its address is /<id>, the TV /<id>/tv, the host /<id>/host. */
    id: g.id,
    /** Host only: where the host and TV screens live, and the PIN that opens the host screen. */
    links: { host: `/${g.id}/host`, tv: `/${g.id}/tv`, pin: g.hostPin },
    /** The missions this game offers, in order. */
    missions: missionsFor(g.settings).map((m) => ({ id: m.id, name: m.name })),
    phase: g.phase, step: g.step, round: g.round, settings: g.settings,
    /**
     * The door, in the lobby: "open" while guests may sign up by name, "closed" once the host has
     * stopped taking names, null for a game whose host listed the guests (and after the deal).
     */
    signups: g.phase !== "lobby" ? null : g.settings.selfJoin ? ("open" as const) : g.players.some((p) => p.self) ? ("closed" as const) : null,
    inFireLoop: g.inFireLoop, fireMsg: g.fireMsg, missionId: g.missionId, usedMissions: g.usedMissions,
    mission: missionNow(g),
    stage: stageOf(g),
    players: listed(g).map((p) => ({
      ...pub(g, p), code: p.code, joined: !!subs.joined[p.id], seen: !!subs.seen[p.id],
    })),
    teams: g.teams.map((t) => ({ name: t.name, members: t.members.map((id) => ({ id, name: nameOf(g, id) })) })),
    missionWinner: g.missionWinner,
    missionSecond: g.missionSecond ?? null,
    trivia: triviaHost(g, subs),
    tune: tuneHost(g),
    /** The whole relay, deck and piles included. The TV gets a trimmed copy; phones get none of it. */
    charades: g.step === "mission" && g.charades ? structuredClone(g.charades) : null,
    tokens: { shield: g.players.filter((p) => p.shield).map((p) => p.id), dagger: g.players.find((p) => p.dagger)?.id ?? null },
    issued: g.issued,
    /** Murder in Plain Sight: the Traitor's card word for word, and who has it, while it's live. Host only. */
    sticker: sideHost(g),
    /** Guests signed out before the deal, whom the host can still bring back. Empty once roles are dealt. */
    removed: g.phase === "lobby" ? (g.removed ?? []).map((p) => ({ id: p.id, name: p.name })) : [],
    /** Every role, for the two non-playing hosts only. Null until the roles are dealt. Never reaches the TV or a phone. */
    allegiance: g.phase === "lobby" ? null : listed(g).map((p) => ({ id: p.id, name: p.name, role: p.role, status: p.status, recruited: p.recruited, out: p.out })),
    rt: {
      stage: g.rt.stage, tie: g.rt.tie, tieRounds: g.rt.tieRounds, count: g.rt.count, banishments: g.inFireLoop ? 1 : g.settings.banishments,
      /** Seats the open vote fills. */
      slots: g.rt.slots,
      /** Decided by the vote and waiting their turn on the TV. Host only. */
      queue: g.rt.banishedIds,
      /** Tied for the last seat(s); a revote or lots follows the queue. */
      pending: g.rt.pending,
      voters, voted: voters.filter((id) => subs.votes[id]),
      shown: g.rt.order.slice(0, g.rt.shown).map(([v, t, w]) => ({ voter: v, target: t, weight: w, dagger: w === 2 })),
      total: g.rt.order.length, tally: tallyShown(g),
      banished: banished ? { id: banished.id, name: banished.name, role: g.rt.stage === "revealed" ? banished.role : null } : null,
    },
    night: g.step === "night" ? { done: al.filter((p) => subs.night[p.id]).map((p) => p.id), total: al.length } : null,
    breakfast: g.step === "breakfast" ? breakfastView(g) : null,
    fire: g.step === "fire" ? { voted: al.filter((p) => subs.fire[p.id]).map((p) => p.id), total: al.length } : null,
    timer: g.timer ?? null,
    winner: g.winner,
    final: finalReport(g, subs),
    log: g.log.filter((l) => !l.secret).slice(-40),
    canUndo: (g.undo?.depth ?? 0) > 0,
    undoLabel: (g.undo?.depth ?? 0) > 0 ? `Undo: ${undoLabel(g, g.undo!.last)}` : "",
    /** The host's read-aloud script for this moment. Stripped from the TV. */
    script: hostScript(g),
  };
}
export type HostView = ReturnType<typeof hostView>;

/**
 * Breakfast so far. `result` carries only the victims revealed yet, so a later victim's name reaches
 * no screen before its own tap. Never the saved player's id: only that a Shield held, once every
 * victim is up.
 */
function breakfastView(g: GameState) {
  const n = g.lastNight;
  const revealed = g.breakfastRevealed;
  const done = revealed >= breakfastSteps(n);
  return {
    revealed,
    total: n?.murdered.length ?? 0,
    done,
    result: revealed > 0 && n
      ? { round: n.round, murdered: n.murdered.slice(0, revealed), shieldHeld: done && n.saved.length > 0, recruit: n.recruit }
      : null,
  };
}

/** The TV shows the title on screen by design, but never the deck or which titles sit in a pile. */
function tvCharades(c: NonNullable<HostView["charades"]>) {
  const { deck: _d, pile, ...rest } = c;
  return { ...rest, pile: Object.fromEntries(Object.entries(pile).map(([team, titles]) => [team, titles.length])) };
}

/** The living-room TV: the host view minus codes, token holders, allegiances, live answers, who has voted, and the log. */
export function tvView(g: GameState, subs: Subs) {
  const {
    tokens: _t, issued: _i, sticker: _s, removed: _rm, log: _l, rev: _r, canUndo: _cu, undoLabel: _ul, script: _sc, allegiance: _a, links: _lk,
    players, rt, night, fire, trivia, charades, breakfast, tune, ...rest
  } = hostView(g, subs);
  const { voters, voted, queue: _q, ...rtPublic } = rt;
  let tvTrivia = null;
  if (trivia) {
    const { counts, questions: _qs, ...t } = trivia;
    tvTrivia = { ...t, counts: trivia.status === "question" ? null : counts };
  }
  return {
    ...rest,
    players: players.map(({ code: _c, ...p }) => p),
    /**
     * The lobby's roll call: every guest's code on the TV until that guest is in, so the room can
     * sign in off the big screen. Gone once the roles are dealt.
     */
    roll: g.phase === "lobby" ? players.map((p) => ({ id: p.id, name: p.name, code: p.joined ? null : p.code, joined: p.joined })) : null,
    rt: { ...rtPublic, voterCount: voters.length, votedCount: voted.length },
    night: night ? { done: night.done.length, total: night.total } : null,
    fire: fire ? { voted: fire.voted.length, total: fire.total } : null,
    trivia: tvTrivia,
    charades: charades ? tvCharades(charades) : null,
    // The names up and the board. The song cue, and who took the Shields, stay with the host.
    tune: tune
      ? {
          status: tune.status, song: tune.song, total: tune.total, cycle: tune.cycle, cycles: tune.cycles, up: tune.up, rows: tune.rows,
          result: tune.result ? { song: tune.result.song, name: tune.result.name, points: tune.result.points, final: tune.result.final } : null,
        }
      : null,
    // How many victims are still to come stays off the TV: it would tell the room a Shield held.
    breakfast: breakfast ? { revealed: breakfast.revealed, result: breakfast.result } : null,
  };
}
export type TvView = ReturnType<typeof tvView>;

/** A relay is on and not yet won: every phone shows the one Charades card. */
const charadesOnPhones = (g: GameState) => g.phase === "play" && g.step === "mission" && !!g.charades && g.charades.status !== "done";

/** Built field by field, never by stripping: a phone must never carry a title, the deck, or a pile. */
function charadesForPhone(c: CharadesState, myTeam: string | null) {
  const activeTeam = c.status === "ready" || c.status === "turn" || c.status === "between" ? (c.order[c.turnIndex] ?? null) : null;
  return { myTeam, status: c.status, activeTeam, scores: { ...c.scores } };
}

export function playerView(g: GameState, subs: Subs, pid: string) {
  const me = find(g, pid)!;
  const isAlive = me.status === "alive";
  const traitor = g.phase !== "lobby" && isEffectiveTraitor(g, subs, pid);
  const team = traitor
    ? listed(g).filter((p) => p.id !== pid && (p.role === "traitor" || isEffectiveTraitor(g, subs, p.id))).map((p) => ({ name: p.name, status: p.status }))
    : null;
  const mission = g.phase === "play" && g.step === "mission" && !charadesOnPhones(g) ? missionNow(g) : null;

  let task:
    | { kind: "wait"; title: string; msg: string }
    | { kind: "role" }
    | { kind: "offer" }
    | {
        kind: "night"; traitor: boolean; need: number; canRecruit: boolean;
        targets: { id: string; name: string }[]; mine: { mode: string; picks: string[]; note: string } | null;
        team: { name: string; mode: string | null; picks: string[]; note: string }[] | null;
        /** Traitors only: targets holding a Shield tonight, who can't be picked. Null on every other phone. */
        shielded: string[] | null;
      }
    | { kind: "vote"; candidates: { id: string; name: string }[]; mine: string | null; tie: boolean }
    | { kind: "fire"; mine: string | null }
    | { kind: "ghost"; candidates: { id: string; name: string }[]; mine: string[] }
    | {
        kind: "trivia"; status: "question" | "results"; index: number; total: number;
        question: { id: string; q: string; answers: string[] }; deadline: number; mine: number | null;
        /** Results only: whether I was right, and which answer was. */
        correct?: boolean; correctIndex?: number; myScore: number;
        /** Results only: my answer landed after the question closed, so it wasn't scored. */
        late?: boolean;
      }
    | {
        kind: "tune"; status: "running" | "done";
        /** True when I'm one of the names up for this song. */
        up: boolean;
        names: string[]; song: number; total: number; cycle: number; cycles: number; myScore: number;
        /** The song just scored, until the host taps Next song. */
        result: { song: number; name: string | null; points: number; mine: boolean } | null;
      }
    | { kind: "over" };

  if (g.phase === "lobby") task = { kind: "wait", title: "You're in", msg: "The host deals roles once everyone has joined. Keep this page open." };
  else if (g.phase === "reveal") task = { kind: "role" };
  // Identical for every role: nothing on a phone may give a Traitor away while the room watches the TV.
  else if (g.phase === "welcome") task = { kind: "wait", title: "Welcome", msg: "Look at the TV. The game starts in a moment." };
  else if (g.phase === "over") task = { kind: "over" };
  else if (!isAlive)
    task = { kind: "ghost", candidates: listed(g).filter((p) => p.id !== pid).map((p) => ({ id: p.id, name: p.name })), mine: subs.ghost[pid] ?? [] };
  else if (g.step === "night") {
    if (pendingOfferFor(g, subs, pid)) task = { kind: "offer" };
    else {
      const mine = subs.night[pid] ?? null;
      task = {
        kind: "night", traitor, need: traitor ? murderCount(g, subs, pid) : 1, canRecruit: traitor && g.recruitNext,
        targets: nightTargets(g, subs, pid).map((p) => ({ id: p.id, name: p.name })),
        mine: mine ? { mode: mine.mode, picks: mine.picks, note: mine.note } : null,
        team: traitor
          ? alive(g)
              .filter((p) => p.id !== pid && isEffectiveTraitor(g, subs, p.id))
              .map((p) => {
                const s = subs.night[p.id];
                return { name: p.name, mode: s?.mode ?? null, picks: (s?.picks ?? []).map((id) => find(g, id)?.name ?? ""), note: s?.note ?? "" };
              })
          : null,
        shielded: traitor ? nightTargets(g, subs, pid).filter((p) => p.shield).map((p) => p.id) : null,
      };
    }
  } else if (g.step === "roundtable") {
    if (g.rt.stage === "voting") {
      task = g.rt.tie.includes(pid)
        ? { kind: "wait", title: "You're in the tie", msg: "The tied players sit this vote out. Everyone else is choosing between you." }
        : { kind: "vote", candidates: voteCandidates(g).filter((p) => p.id !== pid).map((p) => ({ id: p.id, name: p.name })), mine: subs.votes[pid] ?? null, tie: g.rt.tie.length > 0 };
    } else if (g.rt.stage === "discuss") task = { kind: "wait", title: "The Round Table", msg: "Accuse, defend, and listen. Voting opens on your phone when the host is ready." };
    else if (g.rt.stage === "lots") task = { kind: "wait", title: "Eyes on the TV", msg: "Nobody can break this tie with a vote. The host is drawing lots." };
    else task = { kind: "wait", title: "Eyes on the TV", msg: "The votes are being revealed." };
  } else if (g.step === "fire") task = { kind: "fire", mine: subs.fire[pid] ?? null };
  else if (g.step === "breakfast") task = { kind: "wait", title: "Breakfast", msg: "Look at the TV." };
  else if (charadesOnPhones(g)) {
    const c = g.charades!;
    const up = c.status === "ready" && g.teams.find((t) => t.name === c.order[c.turnIndex])?.members.includes(pid);
    task = { kind: "wait", title: relayFor(c.mission).short, msg: up ? "You're up. Pick your guesser." : "Eyes on the TV. If you're the guesser, turn around and don't look." };
  }
  else if (g.step === "mission" && (g.trivia?.status === "question" || g.trivia?.status === "results")) {
    const t = g.trivia;
    const questions = t.questions;
    const q = questions[t.index] ?? { id: "", q: "", answers: ["", "", "", ""], correct: 0 };
    const mineAns = triviaAnswersNow(g, subs)[pid];
    task = {
      kind: "trivia", status: t.status as "question" | "results", index: t.index, total: questions.length,
      question: { id: q.id, q: q.q, answers: q.answers }, deadline: t.startedAt + TRIVIA_SECONDS * 1000,
      mine: mineAns ? mineAns.choice : null, myScore: t.scores[pid] ?? 0,
    };
    if (t.status === "results") {
      task.correct = mineAns?.choice === q.correct;
      task.correctIndex = q.correct;
      task.late = !mineAns && !!subs.trivia[q.id]?.[pid];
    }
  }
  else if (g.step === "mission" && g.tune) {
    const t = tuneHost(g)!;
    task = {
      kind: "tune", status: t.status, up: t.status === "running" && !t.result && t.up.some((x) => x.id === pid),
      names: t.status === "running" && !t.result ? t.up.map((x) => x.name) : [], song: t.song, total: t.total, cycle: t.cycle, cycles: t.cycles,
      myScore: t.rows.find((r) => r.id === pid)?.score ?? 0,
      result: t.result ? { song: t.result.song, name: t.result.name, points: t.result.points, mine: t.result.id === pid } : null,
    };
  } else if (g.step === "mission" && g.missionId === "tune") task = { kind: "wait", title: "Name That Tune", msg: "Name That Tune is about to start. Eyes on the TV." };
  else task = { kind: "wait", title: "Mission", msg: "Play the mission in the room. Shields and the Dagger are on the line." };

  const myTeamRow = g.phase === "play" ? g.teams.find((t) => t.members.includes(pid)) : undefined;
  return {
    me: {
      id: me.id, name: me.name, status: me.status, out: me.out, shield: me.shield, dagger: me.dagger, role: g.phase === "lobby" ? null : me.role, effectiveTraitor: traitor, recruited: me.recruited,
      /** The guest's own code, in the lobby only: what to type if this page closes. */
      code: g.phase === "lobby" ? me.code : null,
    },
    team,
    myTeam: myTeamRow ? { name: myTeamRow.name, members: myTeamRow.members.map((id) => nameOf(g, id)) } : null,
    charades: g.phase === "play" && g.step === "mission" && g.charades ? charadesForPhone(g.charades, myTeamRow?.name ?? null) : null,
    sideMission: sideForPhone(g, me),
    phase: g.phase, step: g.step, round: g.round, inFireLoop: g.inFireLoop, seen: !!subs.seen[pid],
    mission: mission ? { name: mission.name, how: mission.how, reward: mission.reward } : null,
    task,
    /**
     * The Notes panel. A Traitor's is the shared Traitor thread; anyone else's is a private notepad.
     * Same shape either way, so the phone can't tell which it holds.
     */
    notes: isAlive && g.phase === "play"
      ? { lines: (traitor ? subs.chat : (subs.notes[pid] ?? [])).map((m) => ({ from: find(g, m.from)?.name ?? "", mine: m.from === pid, text: m.text, ts: m.ts })) }
      : null,
    players: listed(g).map((p) => pub(g, p)),
    winner: g.winner,
    final: finalReport(g, subs),
  };
}
export type PlayerView = ReturnType<typeof playerView>;
