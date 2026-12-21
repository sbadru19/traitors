import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/content";
import { sideMissionsFor } from "@/lib/packs";
const SIDE_MISSIONS = sideMissionsFor(DEFAULT_SETTINGS);
import { alive, aliveFaithful, aliveTraitors, applyHost, cryptoRng, migrate, newGame } from "@/lib/engine";
import { Service } from "@/lib/service";
import { MemoryStore } from "@/lib/store";
import { TRIVIA_BANK, TRIVIA_CATEGORIES } from "@/lib/trivia-bank";
import { emptySubs, type GameState, type HostAction, type PlayerAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const NAMES = Array.from({ length: 23 }, (_, i) => `Guest ${i + 1}`);
const T0 = 1_000_000;

const seededRng = () => seeded(99);

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

async function setup(seed = 7, names = NAMES) {
  const svc = new Service(new MemoryStore());
  const rng = seeded(seed);
  await svc.createGame({ hostName: "Sam", slug: "game1", names: names, settings: { traitors: 5 } }, rng);
  const gid = "game1";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const act = (pid: string, a: PlayerAction, now = T0) => svc.playerAction(gid, pid, a, now);
  return { svc, gid, st, host, act, rng };
}
type Env = Awaited<ReturnType<typeof setup>>;

async function started(seed = 7, settings: Record<string, unknown> = {}, names = NAMES) {
  const env = await setup(seed, names);
  if (Object.keys(settings).length) await env.host({ type: "settings.set", settings });
  await env.host({ type: "deal" });
  await env.host({ type: "start" });
  await env.host({ type: "begin" });
  return env;
}

/** Every breakfast reveal: one tap per victim, or one for a night nobody died. */
async function serveBreakfast(env: { st: () => Promise<{ state: GameState }>; host: (a: HostAction) => Promise<unknown> }) {
  for (;;) {
    const { state } = await env.st();
    if (state.breakfastRevealed >= Math.max(state.lastNight?.murdered.length ?? 0, 1)) return;
    await env.host({ type: "breakfast.reveal" });
  }
}

/** Everyone but the target votes for the target; the target votes for someone else. */
async function banishOne(env: Env, targetId: string, opts: { open?: boolean } = { open: true }) {
  if (opts.open) await env.host({ type: "rt.openVoting" });
  const { state } = await env.st();
  for (const p of alive(state)) if (p.id !== targetId) await env.act(p.id, { type: "vote", target: targetId });
  await env.act(targetId, { type: "vote", target: alive(state).find((p) => p.id !== targetId)!.id });
  await env.host({ type: "rt.closeVoting" });
  await env.host({ type: "rt.revealAll" });
  await env.host({ type: "rt.banish" });
  await env.host({ type: "rt.revealRole" });
  await env.host({ type: "rt.continue" });
}

/**
 * One vote, two out: `a` gets one more vote than `b`, nobody else gets any. Walks both ceremonies
 * (name, allegiance, continue) so the table ends.
 */
async function banishTwo(env: Env, a: string, b: string) {
  await env.host({ type: "rt.openVoting" });
  const { state } = await env.st();
  const rest = alive(state).filter((p) => p.id !== a && p.id !== b);
  const half = Math.ceil(rest.length / 2);
  for (const [i, p] of rest.entries()) await env.act(p.id, { type: "vote", target: i < half ? a : b });
  await env.act(a, { type: "vote", target: b });
  await env.act(b, { type: "vote", target: a });
  await env.host({ type: "rt.closeVoting" });
  await env.host({ type: "rt.revealAll" });
  await env.host({ type: "rt.banish" });
  for (let i = 0; i < 2; i++) {
    const { state: s } = await env.st();
    if (s.phase !== "play" || s.rt.stage !== "banished") break;
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
  }
}

async function playNight(env: Env) {
  let { state, subs } = await env.st();
  for (const p of alive(state)) {
    ({ state, subs } = await env.st());
    const v = playerView(state, subs, p.id);
    if (v.task.kind !== "night") throw new Error("expected night, got " + v.task.kind);
    const t = v.task;
    if (t.traitor) await env.act(p.id, { type: "night", mode: "murder", picks: t.targets.filter((x) => !t.shielded!.includes(x.id)).slice(0, t.need).map((x) => x.id) });
    else await env.act(p.id, { type: "night", mode: "suspect", picks: [t.targets[0].id] });
  }
  await env.host({ type: "night.seal" });
}

describe("defaults", () => {
  it("uses the settled defaults: 5 Traitors, 2 murders, Fire at 6 or after round 4, no recruitment, 2 banishments", async () => {
    const env = await setup();
    const { state } = await env.st();
    expect(state.settings).toEqual({
      traitors: 5, murders: 2, endgameAt: 6, recruitment: false, discussion: 10, banishments: 2, rounds: 3,
      missions: ["trivia", "flipcup", "charades"], sideMissions: ["sticker", "toast"], watcher: "", triviaCategories: [], title: "Traitors", playlistUrl: "", selfJoin: false,
    });
    expect(state).not.toHaveProperty("pot");
  });

  it("loads a game saved before this version: an old pot is ignored, new fields default", async () => {
    const store = new MemoryStore();
    const svc = new Service(store);
    const rng = seeded(4);
    await svc.createGame({ hostName: "Sam", slug: "game1", names: NAMES, settings: { traitors: 5 } }, rng);
    const gid = "game1";
    const raw = JSON.parse((await store.get(`g:${gid}:state`))!);
    raw.pot = 545;
    delete raw.settings.rounds;
    delete raw.rt.banishedIds;
    delete raw.rt.pending;
    delete raw.rt.slots;
    delete raw.side;
    raw.stickerUsed = false;
    await store.set(`g:${gid}:state`, JSON.stringify(raw));
    const { state, subs } = (await svc.load(gid))!;
    expect(state).not.toHaveProperty("pot");
    expect(state.settings.rounds).toBe(3);
    expect(state.rt).toMatchObject({ banishedIds: [], pending: [], slots: 2 });
    expect(state.side).toBeNull();
    expect(state).not.toHaveProperty("stickerUsed");
    expect(() => hostView(state, subs)).not.toThrow();
    await svc.hostAction(gid, { type: "deal" }, rng);
  });

  it("clamps rounds to 2 to 6", async () => {
    const env = await setup();
    await env.host({ type: "settings.set", settings: { rounds: 9 } });
    expect((await env.st()).state.settings.rounds).toBe(6);
    await env.host({ type: "settings.set", settings: { rounds: 1 } });
    expect((await env.st()).state.settings.rounds).toBe(2);
  });
});

describe("one vote, two banishments", () => {
  it("banishes the top two of one vote, one ceremony at a time, then goes to night", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    const voteId = state.rt.voteId;
    await env.host({ type: "rt.openVoting" });
    const rest = alive(state).filter((p) => p.id !== a.id && p.id !== b.id);
    for (const [i, p] of rest.entries()) await env.act(p.id, { type: "vote", target: i < 11 ? a.id : b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state } = await env.st());
    // A first (11 votes), B queued (10 votes). B is still alive and unrevealed until their turn.
    expect(state.rt.stage).toBe("banished");
    expect(state.rt.banishedId).toBe(a.id);
    expect(state.rt.banishedIds).toEqual([b.id]);
    expect(state.players.find((p) => p.id === b.id)!.status).toBe("alive");
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    ({ state } = await env.st());
    expect(state.rt.stage).toBe("banished");
    expect(state.rt.banishedId).toBe(b.id);
    expect(state.rt.voteId).toBe(voteId);
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    ({ state } = await env.st());
    expect(state.rt.count).toBe(2);
    expect(state.step).toBe("night");
    expect(state.players.filter((p) => p.status === "banished").map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
  });

  /** Votes per [target, count] pair, from players who aren't targets. Returns the tally's ids. */
  async function voteTally(env: Env, counts: number[]) {
    const { state } = await env.st();
    const targets = aliveFaithful(state).slice(0, counts.length);
    const voters = alive(state).filter((p) => !targets.includes(p));
    let i = 0;
    for (const [k, n] of counts.entries()) for (let j = 0; j < n; j++) await env.act(voters[i++].id, { type: "vote", target: targets[k].id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    return targets.map((p) => p.id);
  }

  it("banishes two tied at the top: A5 B5 C2", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const [a, b] = await voteTally(env, [5, 5, 2]);
    await env.host({ type: "rt.banish" });
    const { state } = await env.st();
    expect([state.rt.banishedId, ...state.rt.banishedIds].sort()).toEqual([a, b].sort());
    expect(state.rt.pending).toEqual([]);
  });

  it("banishes the clear one and revotes the tie for the last seat: A5 B3 C3 D1", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const [a, b, c] = await voteTally(env, [5, 3, 3, 1]);
    await env.host({ type: "rt.banish" });
    let { state, subs } = await env.st();
    expect(state.rt.banishedId).toBe(a);
    expect(state.rt.banishedIds).toEqual([]);
    expect(state.rt.pending.sort()).toEqual([b, c].sort());
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    ({ state, subs } = await env.st());
    expect(state.rt.stage).toBe("voting");
    expect(state.rt.tie.sort()).toEqual([b, c].sort());
    expect(state.rt.slots).toBe(1);
    expect(playerView(state, subs, b).task.kind).toBe("wait");
    // The revote: everyone else picks between B and C, one seat.
    for (const p of alive(state)) if (p.id !== b && p.id !== c) await env.act(p.id, { type: "vote", target: c });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state } = await env.st());
    expect(state.rt.banishedId).toBe(c);
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    ({ state } = await env.st());
    expect(state.step).toBe("night");
    expect(state.players.find((p) => p.id === b)!.status).toBe("alive");
  });

  it("revotes all three for two seats: A4 B4 C4, then lots on a second tie", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const [a, b, c] = await voteTally(env, [4, 4, 4]);
    await env.host({ type: "rt.banish" });
    let { state } = await env.st();
    expect(state.rt.stage).toBe("voting");
    expect(state.rt.tie.sort()).toEqual([a, b, c].sort());
    expect(state.rt.slots).toBe(2);
    // A second three-way tie goes to lots for both seats.
    const voters = alive(state).filter((p) => ![a, b, c].includes(p.id));
    for (const [i, p] of voters.slice(0, 18).entries()) await env.act(p.id, { type: "vote", target: [a, b, c][i % 3] });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state } = await env.st());
    expect(state.rt.stage).toBe("lots");
    await env.host({ type: "rt.drawLots" });
    ({ state } = await env.st());
    expect(state.rt.stage).toBe("banished");
    expect(state.rt.banishedIds).toHaveLength(1);
    expect([a, b, c]).toContain(state.rt.banishedId);
  });

  it("never banishes a player nobody voted for", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const [a] = await voteTally(env, [6]);
    await env.host({ type: "rt.banish" });
    const { state } = await env.st();
    expect(state.rt.banishedId).toBe(a);
    expect(state.rt.banishedIds).toEqual([]);
    expect(state.rt.pending).toEqual([]);
  });

  it("decides seats by the boundary rule", async () => {
    const { decideBanished } = await import("@/lib/engine");
    const r = seededRng();
    expect(decideBanished(["A", "B", "C"], { A: 5, B: 5, C: 2 }, 2, r)).toEqual({ clear: expect.arrayContaining(["A", "B"]), tied: [] });
    const x = decideBanished(["A", "B", "C", "D"], { A: 5, B: 3, C: 3, D: 1 }, 2, r);
    expect(x.clear).toEqual(["A"]);
    expect(x.tied.sort()).toEqual(["B", "C"]);
    expect(decideBanished(["A", "B", "C"], { A: 4, B: 4, C: 4 }, 2, r).clear).toEqual([]);
    expect(decideBanished(["A"], { A: 3 }, 2, r)).toEqual({ clear: ["A"], tied: [] });
    expect(decideBanished(["A", "B", "C"], { A: 5, B: 4, C: 4 }, 1, r)).toEqual({ clear: ["A"], tied: [] });
  });

  it("rejects the old `again` flow: rt.continue needs no flag", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    const { state, subs } = await env.st();
    expect(() => applyHost(state, subs, { type: "rt.continue" })).toThrow(/Reveal/);
  });

  it("does only one banishment per visit in the Fire of Truth loop", async () => {
    // 15 guests with the Fire at 13: two banishments light it straight away.
    const env = await started(7, { endgameAt: 13 }, NAMES.slice(0, 15));
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    ({ state } = await env.st());
    expect(state.step).toBe("fire");
    expect(hostView(state, (await env.st()).subs).log.some((l) => l.t === "13 players remain. The Fire of Truth is lit.")).toBe(true);
    for (const p of alive(state)) await env.act(p.id, { type: "fire", choice: "banish" });
    await env.host({ type: "fire.verdict" });
    ({ state } = await env.st());
    expect(state.inFireLoop).toBe(true);
    expect(state.rt.slots).toBe(1);
    await banishOne(env, aliveFaithful(state)[0].id);
    ({ state } = await env.st());
    expect(state.step).toBe("fire");
  });

  it("keeps the Dagger through the one vote, then it expires with the table", async () => {
    const env = await started();
    let { state } = await env.st();
    const holder = aliveFaithful(state)[0];
    await env.host({ type: "token.give", kind: "dagger", pid: holder.id });
    await env.host({ type: "goto.roundtable" });
    const others = aliveFaithful(state).filter((p) => p.id !== holder.id);
    await banishTwo(env, others[0].id, others[1].id);
    ({ state } = await env.st());
    expect(state.players.some((p) => p.dagger)).toBe(false);
  });

  it("never says second banishment on a phone or the TV", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const { state, subs } = await env.st();
    const text = JSON.stringify([tvView(state, subs), ...alive(state).map((p) => playerView(state, subs, p.id))]);
    expect(text).not.toMatch(/second banishment/i);
  });
});

describe("rounds and the Fire of Truth", () => {
  it("lights the fire after the Round Table of the last round, and logs why", async () => {
    const env = await started(7, { rounds: 2, banishments: 1, murders: 1 });
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    await banishOne(env, aliveFaithful(state)[0].id);
    ({ state } = await env.st());
    expect(state.step).toBe("night");
    await playNight(env);
    await serveBreakfast(env);
    await env.host({ type: "breakfast.continue" });
    await env.host({ type: "goto.roundtable" });
    ({ state } = await env.st());
    await banishOne(env, aliveFaithful(state)[0].id);
    let subs;
    ({ state, subs } = await env.st());
    expect(state.round).toBe(2);
    expect(state.step).toBe("fire");
    expect(hostView(state, subs).log.some((l) => l.t === "Round 2 was the last. The Fire of Truth is lit.")).toBe(true);
  });
});

describe("night murders", () => {
  async function toNight(seed = 7) {
    const env = await started(seed);
    await env.host({ type: "goto.roundtable" });
    const { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    expect((await env.st()).state.step).toBe("night");
    return env;
  }

  it("murders the full count when the host seals with no Traitor picks", async () => {
    const env = await toNight();
    await env.host({ type: "night.seal", force: true });
    const { state } = await env.st();
    expect(state.lastNight!.murdered).toHaveLength(2);
    expect(new Set(state.lastNight!.murdered).size).toBe(2);
    for (const id of state.lastNight!.murdered) expect(state.players.find((p) => p.id === id)!.role).toBe("faithful");
  });

  it("murders the full count when every Traitor picks the same one name", async () => {
    const env = await toNight();
    const { state, subs } = await env.st();
    const victim = aliveFaithful(state)[0];
    // A phone must name two, so a single shared name only reaches the seal through stored picks.
    const one = structuredClone(subs);
    for (const t of aliveTraitors(state)) one.night[t.id] = { mode: "murder", picks: [victim.id], note: "" };
    const out = applyHost(state, one, { type: "night.seal", force: true }, seeded(3));
    expect(out.state.lastNight!.murdered).toHaveLength(2);
    expect(out.state.lastNight!.murdered[0]).toBe(victim.id);
    expect(out.state.players.find((p) => p.id === out.state.lastNight!.murdered[1])!.role).toBe("faithful");
  });

  it("still converts a shielded victim into saved", async () => {
    const env = await toNight();
    const { state, subs } = await env.st();
    const [x, y] = aliveFaithful(state);
    const g = structuredClone(state);
    g.players.find((p) => p.id === x.id)!.shield = true;
    const picks = structuredClone(subs);
    for (const t of aliveTraitors(state)) picks.night[t.id] = { mode: "murder", picks: [x.id, y.id], note: "" };
    const out = applyHost(g, picks, { type: "night.seal", force: true });
    expect(out.state.lastNight!.saved).toEqual([x.id]);
    expect(out.state.lastNight!.murdered).toEqual([y.id]);
  });
});

describe("ghost timing", () => {
  it("keeps a murdered player alive on their phone until the TV reveals breakfast", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    await playNight(env);
    let subs;
    ({ state, subs } = await env.st());
    const victim = state.lastNight!.murdered[0];
    const before = playerView(state, subs, victim);
    expect(before.me.status).toBe("alive");
    expect(before.task.kind).toBe("wait");
    expect(before.task.kind === "wait" && before.task.msg).toContain("Look at the TV");
    expect(before.players.find((p) => p.id === victim)!.status).toBe("alive");
    expect(tvView(state, subs).players.find((p) => p.id === victim)!.status).toBe("alive");
    expect(tvView(state, subs).breakfast!.result).toBeNull();
    await env.host({ type: "breakfast.reveal" });
    ({ state, subs } = await env.st());
    expect(playerView(state, subs, victim).task.kind).toBe("ghost");
  });

  it("reveals the murders one at a time: one victim per tap, the second hidden until its own tap", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    await playNight(env);
    let subs;
    ({ state, subs } = await env.st());
    const [v1, v2] = state.lastNight!.murdered;
    const name = (id: string) => state.players.find((p) => p.id === id)!.name;
    expect(state.breakfastRevealed).toBe(0);
    await expect(env.host({ type: "breakfast.continue" })).rejects.toThrow("Reveal breakfast first.");

    const first = await env.host({ type: "breakfast.reveal" });
    expect(first.narration).toContain(`${name(v1)} will not be joining us`);
    expect(first.narration).not.toContain(name(v2));
    ({ state, subs } = await env.st());
    expect(state.breakfastRevealed).toBe(1);
    expect(state.players.find((p) => p.id === v1)!.status).toBe("murdered");
    expect(state.players.find((p) => p.id === v2)!.status).toBe("alive");
    expect(hostView(state, subs).breakfast).toMatchObject({ revealed: 1, total: 2, done: false });
    expect(hostView(state, subs).undoLabel).toBe("Undo: Reveal a murder");
    const tvJson = JSON.stringify(tvView(state, subs).breakfast);
    expect(tvJson).toContain(v1);
    expect(tvJson).not.toContain(v2);
    expect(playerView(state, subs, v1).task.kind).toBe("ghost");
    expect(playerView(state, subs, v2).task.kind).toBe("wait");
    for (const p of alive(state)) expect(JSON.stringify(playerView(state, subs, p.id).task)).not.toContain(v2);
    await expect(env.host({ type: "breakfast.continue" })).rejects.toThrow("Reveal breakfast first.");

    // Undo steps back exactly one reveal.
    await env.host({ type: "undo" });
    ({ state } = await env.st());
    expect(state.breakfastRevealed).toBe(0);
    expect(state.players.find((p) => p.id === v1)!.status).toBe("alive");
    await env.host({ type: "breakfast.reveal" });

    const second = await env.host({ type: "breakfast.reveal" });
    expect(second.narration).toContain(name(v1));
    expect(second.narration).toContain(name(v2));
    ({ state, subs } = await env.st());
    expect(state.breakfastRevealed).toBe(2);
    expect(state.players.find((p) => p.id === v2)!.status).toBe("murdered");
    expect(hostView(state, subs).breakfast).toMatchObject({ revealed: 2, total: 2, done: true, result: { murdered: [v1, v2] } });
    expect(hostView(state, subs).log.slice(-2).map((l) => l.t)).toEqual([`Murdered: ${name(v1)}.`, `Murdered: ${name(v2)}.`]);
    await expect(env.host({ type: "breakfast.reveal" })).rejects.toThrow("Breakfast has already been served.");
    await env.host({ type: "breakfast.continue" });
    ({ state } = await env.st());
    expect(state.step).toBe("mission");
  });

  it("migrate turns a stored breakfastShown into a reveal count", () => {
    const g = newGame("g", NAMES, seeded());
    const old = g as GameState & { breakfastShown?: boolean };
    const night = { round: 1, murdered: [g.players[0].id, g.players[1].id], saved: [], recruit: false };
    const load = (shown: boolean, n: GameState["lastNight"]) => {
      const c = structuredClone(old) as GameState & { breakfastShown?: boolean };
      delete (c as { breakfastRevealed?: number }).breakfastRevealed;
      c.breakfastShown = shown;
      c.lastNight = n;
      const m = migrate(c);
      expect("breakfastShown" in m).toBe(false);
      return m.breakfastRevealed;
    };
    expect(load(false, night)).toBe(0);
    expect(load(true, night)).toBe(2);
    expect(load(true, { ...night, murdered: [] })).toBe(1);
    expect(load(false, null)).toBe(0);
  });
});

describe("Shield at breakfast", () => {
  it("says a Shield held and never names the holder", async () => {
    const env = await started(9, { murders: 1 });
    let { state, subs } = await env.st();
    const target = aliveFaithful(state)[0];
    await env.host({ type: "token.give", kind: "shield", pid: target.id });
    ({ state, subs } = await env.st());
    // The Shield is private: other phones and the TV can't see it.
    const other = aliveFaithful(state)[1];
    expect(playerView(state, subs, other.id).players.find((p) => p.id === target.id)).not.toHaveProperty("shield");
    expect(playerView(state, subs, target.id).me.shield).toBe(true);
    expect(tvView(state, subs)).not.toHaveProperty("log");
    expect(hostView(state, subs).log.some((l) => l.t.includes(target.name))).toBe(false);
    await env.host({ type: "goto.roundtable" });
    const fs = aliveFaithful(state).filter((p) => p.id !== target.id);
    await banishTwo(env, fs[0].id, fs[1].id);
    ({ state } = await env.st());
    // Traitors can't pick a Shield holder. The breakfast copy still holds for a Shield handed out
    // after the Traitors lock in.
    await expect(env.act(aliveTraitors(state)[0].id, { type: "night", mode: "murder", picks: [target.id] })).rejects.toThrow(
      `${target.name} has a Shield tonight.`,
    );
    await env.host({ type: "token.take", kind: "shield", pid: target.id });
    for (const p of alive(state)) {
      if (p.role === "traitor") await env.act(p.id, { type: "night", mode: "murder", picks: [target.id] });
      else await env.act(p.id, { type: "night", mode: "suspect", picks: [alive(state).find((x) => x.id !== p.id)!.id] });
    }
    await env.host({ type: "token.give", kind: "shield", pid: target.id });
    await env.host({ type: "night.seal" });
    const out = await env.host({ type: "breakfast.reveal" });
    // Round 2 breakfast also opens the Traitors' sticker mission, announced to the room.
    expect(out.narration).toBe("Nobody was murdered. A Shield held.");
    ({ state, subs } = await env.st());
    const hv = hostView(state, subs);
    expect(hv.breakfast!.result).toEqual({ round: 1, murdered: [], shieldHeld: true, recruit: false });
    expect(JSON.stringify(hv.breakfast)).not.toContain(target.id);
    expect(hv.log.at(-1)!.t).toBe("Nobody was murdered. A Shield held.");
  });
});

describe("Dagger reveal", () => {
  it("flags the Dagger vote in rt.shown", async () => {
    const env = await started(5);
    let { state, subs } = await env.st();
    const [a, b, c, d] = alive(state);
    await env.host({ type: "token.give", kind: "dagger", pid: c.id });
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    await env.act(c.id, { type: "vote", target: a.id });
    await env.act(d.id, { type: "vote", target: b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    ({ state, subs } = await env.st());
    const shown = hostView(state, subs).rt.shown;
    expect(shown.find((s) => s.voter === c.id)).toMatchObject({ weight: 2, dagger: true });
    expect(shown.find((s) => s.voter === d.id)).toMatchObject({ weight: 1, dagger: false });
    expect(tvView(state, subs).rt.shown).toEqual(shown);
  });
});

describe("teams and mission results", () => {
  it("deals balanced, shuffled teams from alive players and shows them on every phone", async () => {
    const env = await started();
    await env.host({ type: "teams.deal", count: 5 });
    const { state, subs } = await env.st();
    expect(state.teams.map((t) => t.name)).toEqual(["Oak", "Ash", "Elm", "Yew", "Birch"]);
    const sizes = state.teams.map((t) => t.members.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    const all = state.teams.flatMap((t) => t.members);
    expect(new Set(all).size).toBe(23);
    expect(all).not.toEqual(state.players.map((p) => p.id));
    const p = state.players[0];
    const mine = state.teams.find((t) => t.members.includes(p.id))!;
    expect(playerView(state, subs, p.id).myTeam).toEqual({ name: mine.name, members: mine.members.map((id) => state.players.find((x) => x.id === id)!.name) });
    expect(hostView(state, subs).teams[0].members[0]).toHaveProperty("name");
    expect(tvView(state, subs).teams).toHaveLength(5);
  });

  it("clears teams when night falls", async () => {
    const env = await started();
    await env.host({ type: "teams.deal", count: 2 });
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    expect(state.teams).toHaveLength(2);
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    ({ state } = await env.st());
    expect(state.step).toBe("night");
    expect(state.teams).toEqual([]);
  });

  it("deals about four to a team by default, with the mission's own team names", async () => {
    const env = await started(7, {}, NAMES.slice(0, 16));
    await env.host({ type: "mission.pick", id: "flipcup" });
    await env.host({ type: "teams.deal" });
    let { state } = await env.st();
    expect(state.teams.map((t) => t.name)).toEqual(["Oak", "Ash", "Elm", "Yew"]);
    expect(state.teams.every((t) => t.members.length === 4)).toBe(true);
    await env.host({ type: "mission.pick", id: "charades" });
    await env.host({ type: "teams.deal", count: 4 });
    ({ state } = await env.st());
    expect(state.teams.map((t) => t.name)).toEqual(["Tower", "Dungeon", "Chapel", "Gatehouse"]);
    const { defaultTeamCount } = await import("@/lib/engine");
    expect(defaultTeamCount(7)).toBe(2);
    expect(defaultTeamCount(16)).toBe(4);
    expect(defaultTeamCount(20)).toBe(5);
  });

  it("ranks a team mission: a Shield for every winner, the Dagger to one runner-up", async () => {
    const env = await started();
    await env.host({ type: "mission.pick", id: "flipcup" });
    await env.host({ type: "teams.deal", count: 3 });
    await expect(env.host({ type: "mission.rank", first: "Ash", second: "Ash" })).rejects.toThrow(/different/);
    await env.host({ type: "mission.rank", first: "Ash", second: "Elm" });
    let { state, subs } = await env.st();
    const ash = state.teams.find((t) => t.name === "Ash")!.members;
    const elm = state.teams.find((t) => t.name === "Elm")!.members;
    expect(state.missionWinner).toBe("Ash");
    expect(state.missionSecond).toBe("Elm");
    expect(state.players.filter((p) => p.shield).map((p) => p.id).sort()).toEqual([...ash].sort());
    const dagger = state.players.filter((p) => p.dagger);
    expect(dagger).toHaveLength(1);
    expect(elm).toContain(dagger[0].id);
    expect(state.issued).toEqual({ shield: ash.length, dagger: 1 });
    expect(hostView(state, subs).tokens.shield.sort()).toEqual([...ash].sort());
    expect(tvView(state, subs)).not.toHaveProperty("tokens");
    // Each holder's phone says so; nobody else's does.
    expect(playerView(state, subs, ash[0]).me.shield).toBe(true);
    expect(playerView(state, subs, dagger[0].id).me.dagger).toBe(true);
    // One result per mission.
    await expect(env.host({ type: "mission.rank", first: "Oak", second: "Ash" })).rejects.toThrow(/already won/);
    // The host can still hand out more Shields: there's no per-round cap.
    const other = alive(state).find((p) => !p.shield)!;
    await env.host({ type: "token.give", kind: "shield", pid: other.id });
    ({ state } = await env.st());
    expect(state.players.find((p) => p.id === other.id)!.shield).toBe(true);
    await expect(env.host({ type: "token.give", kind: "shield", pid: other.id })).rejects.toThrow(/already holds/);
    // Taking one back works as before.
    await env.host({ type: "token.take", kind: "shield", pid: other.id });
    ({ state } = await env.st());
    expect(state.players.find((p) => p.id === other.id)!.shield).toBe(false);
  });

  it("refuses mission.rank for Charades, which ranks itself", async () => {
    const env = await started();
    await env.host({ type: "mission.pick", id: "charades" });
    await env.host({ type: "teams.deal", count: 4 });
    await expect(env.host({ type: "mission.rank", first: "Tower", second: "Dungeon" })).rejects.toThrow(/Charades/);
  });

  it("never gives the Dagger to a Shield holder when someone else on the team can take it", async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const env = await started(seed);
      await env.host({ type: "mission.pick", id: "flipcup" });
      await env.host({ type: "teams.deal", count: 2 });
      let { state } = await env.st();
      const oak = state.teams.find((t) => t.name === "Oak")!.members;
      // Every Oak but one already holds a Shield.
      for (const id of oak.slice(1)) await env.host({ type: "token.give", kind: "shield", pid: id });
      await env.host({ type: "mission.rank", first: "Ash", second: "Oak" });
      ({ state } = await env.st());
      expect(state.players.find((p) => p.dagger)!.id).toBe(oak[0]);
    }
  });

  it("allows one Dagger per round and resets the counters after night", async () => {
    const env = await started();
    let { state } = await env.st();
    const [a, b, c, d] = aliveFaithful(state);
    await env.host({ type: "token.give", kind: "dagger", pid: a.id });
    await expect(env.host({ type: "token.give", kind: "dagger", pid: b.id })).rejects.toThrow(/Dagger/);
    await env.host({ type: "goto.roundtable" });
    await banishTwo(env, c.id, d.id);
    await playNight(env);
    ({ state } = await env.st());
    expect(state.issued).toEqual({ shield: 0, dagger: 0 });
    await serveBreakfast(env);
    await env.host({ type: "breakfast.continue" });
    ({ state } = await env.st());
    await env.host({ type: "token.give", kind: "dagger", pid: alive(state)[0].id });
  });

  it("rejects an unknown team", async () => {
    const env = await started();
    await env.host({ type: "teams.deal", count: 2 });
    await expect(env.host({ type: "mission.rank", first: "Pine", second: "Oak" })).rejects.toThrow(/team/);
  });
});

describe("the default missions", () => {
  it("are Trivia Sprint, Flip Cup, and the Charades Relay, with no Minute to Win It", async () => {
    const env = await started();
    await expect(env.host({ type: "mission.pick", id: "minute" })).rejects.toThrow(/Unknown mission/);
    const { ALL_MISSIONS, DEFAULT_MISSIONS } = await import("@/lib/content");
    expect(DEFAULT_MISSIONS).toEqual(["trivia", "flipcup", "charades"]);
    for (const m of ALL_MISSIONS) expect(m.reward).not.toMatch(/\$|pot/i);
    const { hostActionSchema } = await import("@/lib/schemas");
    expect(hostActionSchema.safeParse({ type: "mission.stunt", id: "cupstack" }).success).toBe(false);
  });
});

describe("Trivia Sprint", () => {
  it("scores fast correct answers higher, enforces the window, and keeps one answer per player", async () => {
    const env = await started();
    await env.host({ type: "trivia.start" }, T0);
    let { state, subs } = await env.st();
    const TRIVIA = state.trivia!.questions;
    const q = TRIVIA[0];
    const [p1, p2, p3, p4, p5] = alive(state);
    const wrong = (q.correct + 1) % 4;
    // Phones see the question but not the answer.
    const v = playerView(state, subs, p1.id);
    expect(v.task.kind).toBe("trivia");
    expect(JSON.stringify(v.task)).not.toContain('"correct"');
    expect(v.task.kind === "trivia" && v.task.deadline).toBe(T0 + 15000);
    await env.act(p1.id, { type: "trivia.answer", qid: q.id, choice: q.correct }, T0);
    await env.act(p2.id, { type: "trivia.answer", qid: q.id, choice: q.correct }, T0 + 7500);
    await env.act(p3.id, { type: "trivia.answer", qid: q.id, choice: q.correct }, T0 + 14900);
    await env.act(p4.id, { type: "trivia.answer", qid: q.id, choice: wrong }, T0 + 1000);
    await env.act(p5.id, { type: "trivia.answer", qid: q.id, choice: q.correct }, T0 + 16400); // inside the grace
    await expect(env.act(p1.id, { type: "trivia.answer", qid: q.id, choice: wrong }, T0 + 2000)).rejects.toThrow(/already/);
    await expect(env.act(p1.id, { type: "trivia.answer", qid: TRIVIA[1].id, choice: 0 }, T0)).rejects.toThrow();
    ({ state, subs } = await env.st());
    expect(tvView(state, subs).trivia!.answered).toBe(5);
    // The TV gets the running count, never which answer anyone chose.
    expect(tvView(state, subs).trivia!.counts).toBeNull();
    expect(hostView(state, subs).trivia!.counts[q.correct]).toBe(4);
    // Past the time and its grace, the next poll closes the question; nobody taps anything.
    await expect(env.act(p2.id, { type: "trivia.answer", qid: q.id, choice: 0 }, T0 + 16600)).rejects.toThrow(/closed/);
    ({ state, subs } = await env.st());
    expect(state.trivia!.status).toBe("results");
    expect(state.trivia!.scores[p1.id]).toBe(1000);
    expect(state.trivia!.scores[p2.id]).toBe(500);
    expect(state.trivia!.scores[p3.id]).toBe(500);
    expect(state.trivia!.scores[p4.id] ?? 0).toBe(0);
    expect(state.trivia!.scores[p5.id]).toBe(500);
    const r1 = playerView(state, subs, p1.id).task;
    expect(r1).toMatchObject({ kind: "trivia", status: "results", correct: true, myScore: 1000 });
    expect(playerView(state, subs, p4.id).task).toMatchObject({ correct: false, myScore: 0 });
    // Answers after the question closes are refused.
    await expect(env.act(p2.id, { type: "trivia.answer", qid: q.id, choice: 0 }, T0 + 17100)).rejects.toThrow();
    const hv = hostView(state, subs);
    expect(hv.trivia!.scoreboard[0]).toMatchObject({ id: p1.id, score: 1000 });
    // The board lists everyone who played, and only them.
    expect(hv.trivia!.scoreboard.map((r) => r.id).sort()).toEqual([p1, p2, p3, p4, p5].map((p) => p.id).sort());
    expect(hv.trivia!.perQuestion[0].counts[q.correct]).toBe(4);
  });

  it("scores the second question and awards Shields to the top three and the Dagger to fourth to tenth", async () => {
    const env = await started(13);
    await env.host({ type: "trivia.start" }, T0);
    let { state } = await env.st();
    const TRIVIA = state.trivia!.questions;
    const ps = alive(state);
    // Q1: twelve answer right, faster the earlier they are in the list; three answer wrong.
    for (const [i, p] of ps.slice(0, 12).entries()) await env.act(p.id, { type: "trivia.answer", qid: TRIVIA[0].id, choice: TRIVIA[0].correct }, T0 + i * 500);
    for (const p of ps.slice(12, 15)) await env.act(p.id, { type: "trivia.answer", qid: TRIVIA[0].id, choice: (TRIVIA[0].correct + 1) % 4 }, T0);
    await env.host({ type: "trivia.advance" }, T0 + 20000);
    ({ state } = await env.st());
    expect(state.trivia!.status).toBe("question");
    expect(state.trivia!.index).toBe(1);
    expect(state.trivia!.startedAt).toBe(T0 + 20000);
    await env.host({ type: "trivia.finish" }, T0 + 40000);
    ({ state } = await env.st());
    expect(state.trivia!.status).toBe("done");
    const shields = state.players.filter((p) => p.shield).map((p) => p.id);
    expect(shields.sort()).toEqual(ps.slice(0, 3).map((p) => p.id).sort());
    const dagger = state.players.filter((p) => p.dagger).map((p) => p.id);
    expect(dagger).toHaveLength(1);
    expect(ps.slice(3, 10).map((p) => p.id)).toContain(dagger[0]);
    expect(state.issued).toEqual({ shield: 3, dagger: 1 });
    await expect(env.host({ type: "trivia.finish" }, T0 + 40000)).rejects.toThrow();
  });

  it("gives no Dagger when nobody below third scored", async () => {
    const env = await started(13);
    await env.host({ type: "trivia.start" }, T0);
    const { state } = await env.st();
    const TRIVIA = state.trivia!.questions;
    const ps = alive(state);
    for (const p of ps.slice(0, 2)) await env.act(p.id, { type: "trivia.answer", qid: TRIVIA[0].id, choice: TRIVIA[0].correct }, T0);
    await env.host({ type: "trivia.finish" }, T0 + 20000);
    const after = (await env.st()).state;
    expect(after.players.filter((p) => p.shield)).toHaveLength(2);
    expect(after.players.some((p) => p.dagger)).toBe(false);
  });

  it("breaks a tie at third place at random, still three Shields", async () => {
    const env = await started(21);
    await env.host({ type: "trivia.start" }, T0);
    const { state } = await env.st();
    const TRIVIA = state.trivia!.questions;
    const ps = alive(state);
    // Five tie on the same score.
    for (const p of ps.slice(0, 5)) await env.act(p.id, { type: "trivia.answer", qid: TRIVIA[0].id, choice: TRIVIA[0].correct }, T0);
    await env.host({ type: "trivia.finish" }, T0 + 20000);
    const after = (await env.st()).state;
    const shields = after.players.filter((p) => p.shield).map((p) => p.id);
    expect(shields).toHaveLength(3);
    for (const id of shields) expect(ps.slice(0, 5).map((p) => p.id)).toContain(id);
    const dagger = after.players.find((p) => p.dagger)!;
    expect(ps.slice(0, 5).map((p) => p.id)).toContain(dagger.id);
    expect(shields).not.toContain(dagger.id);
  });

  it("closes a question on any poll once its time is up, bumping every screen", async () => {
    const env = await started();
    await env.host({ type: "trivia.start" }, T0);
    const TRIVIA = (await env.st()).state.trivia!.questions;
    const { pollScreen, pollMe } = await import("@/lib/poll");
    const before = await pollScreen(env.svc, env.gid, "tv", "", T0 + 1000);
    const v0 = before.body.v;
    expect((await env.st()).state.trivia!.status).toBe("question");
    // Inside the window and its grace: nothing moves.
    await pollScreen(env.svc, env.gid, "host", "", T0 + 16_400);
    expect((await env.st()).state.trivia!.status).toBe("question");
    const rev0 = (await env.st()).state.rev;
    // A phone's poll past the grace closes it.
    const { state } = await env.st();
    const me = state.players[0];
    const r = await pollMe(env.svc, { g: env.gid, p: me.id, s: 0 }, "", T0 + 16_600);
    expect(r.status).toBe(200);
    const after = (await env.st()).state;
    expect(after.trivia!.status).toBe("results");
    expect(after.rev).toBe(rev0! + 1);
    expect((await pollScreen(env.svc, env.gid, "tv", String(v0), T0 + 17_000)).body.same).toBeUndefined();
    // A host action after the close lands on the results.
    await env.host({ type: "trivia.advance" }, T0 + 18_000);
    expect((await env.st()).state.trivia!.index).toBe(1);
  });

  it("closes an overdue question before applying the host's action", async () => {
    const env = await started();
    await env.host({ type: "trivia.start" }, T0);
    const TRIVIA = (await env.st()).state.trivia!.questions;
    // Nobody polled: the host's Next question still works, because the close happens first.
    await env.host({ type: "trivia.advance" }, T0 + 30_000);
    const { state } = await env.st();
    expect(state.trivia!.index).toBe(1);
    expect(state.trivia!.answers[TRIVIA[0].id]).toEqual({});
  });

  it("walks every question to done", async () => {
    const env = await started();
    await env.host({ type: "trivia.start" }, T0);
    const TRIVIA = (await env.st()).state.trivia!.questions;
    for (let i = 0; i < TRIVIA.length; i++) {
      await env.host({ type: "trivia.next" }, T0);
      await env.host({ type: "trivia.advance" }, T0);
    }
    const { state } = await env.st();
    expect(state.trivia!.status).toBe("done");
    expect(TRIVIA).toHaveLength(10);
    expect(TRIVIA.every((q) => q.answers.length === 4 && q.correct >= 0 && q.correct < 4)).toBe(true);
    // The bank behind it: fourteen a category, every id unique.
    for (const c of TRIVIA_CATEGORIES) expect(TRIVIA_BANK.filter((q) => q.category === c.id)).toHaveLength(14);
    expect(new Set(TRIVIA_BANK.map((q) => q.id)).size).toBe(TRIVIA_BANK.length);
    await env.host({ type: "trivia.finish" }, T0);
    expect((await env.st()).state.players.some((p) => p.shield || p.dagger)).toBe(false);
  });
});

describe("Murder in Plain Sight", () => {
  async function toRound2(seed = 7) {
    const env = await started(seed);
    await env.host({ type: "goto.roundtable" });
    const { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    await playNight(env);
    return env;
  }

  /** From round 2 breakfast to round 3 breakfast, with no side-mission murder in round 2. */
  async function toRound3(env: Env) {
    await serveBreakfast(env);
    await env.host({ type: "breakfast.continue" });
    await env.host({ type: "goto.roundtable" });
    const { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    await playNight(env);
  }

  it("goes to exactly one alive Traitor at round 2 breakfast, never in round 1", async () => {
    const env = await started();
    let { state, subs } = await env.st();
    expect(state.side).toBeNull();
    for (const p of alive(state)) expect(playerView(state, subs, p.id).sideMission).toBeNull();
    const env2 = await toRound2();
    ({ state, subs } = await env2.st());
    expect(state.round).toBe(2);
    expect(state.step).toBe("breakfast");
    expect(state.side).toMatchObject({ round: 2, used: false });
    const assignee = state.players.find((p) => p.id === state.side!.assignee)!;
    expect(assignee.role).toBe("traitor");
    expect(assignee.status).toBe("alive");
    const cards = alive(state).map((p) => [p, playerView(state, subs, p.id).sideMission] as const);
    expect(cards.filter(([, c]) => c?.mine)).toHaveLength(1);
    expect(cards.find(([, c]) => c?.mine)![0].id).toBe(assignee.id);
  });

  it("shows the task to its Traitor, a read-only card to the other Traitors, nothing to Faithful or the TV", async () => {
    const env = await toRound2();
    let { state, subs } = await env.st();
    const assignee = state.players.find((p) => p.id === state.side!.assignee)!;
    const other = aliveTraitors(state).find((p) => p.id !== assignee.id)!;
    const f = aliveFaithful(state)[0];
    const text = SIDE_MISSIONS[0].traitorText;
    expect(playerView(state, subs, assignee.id).sideMission).toEqual({ mine: true, round: 2, text, holder: null });
    // The other Traitors know who has it and what it is. There's nothing for them to do.
    expect(playerView(state, subs, other.id).sideMission).toMatchObject({ mine: false, round: 2, holder: assignee.name });
    expect(playerView(state, subs, other.id).sideMission!.text).toContain(`This is ${assignee.name}'s alone.`);
    expect(playerView(state, subs, f.id).sideMission).toBeNull();
    expect(JSON.stringify(playerView(state, subs, f.id))).not.toContain(text);
    // The host card names the assignee and quotes the task, word for word. The TV gets neither.
    let hv = hostView(state, subs);
    expect(hv.sticker).toMatchObject({ live: true, round: 2, name: "The sticker", text, assignee: { id: assignee.id, name: assignee.name } });
    expect(hv.sticker.step).toBe(`${assignee.name} has it from now. Nobody else knows. Say nothing until the Round Table.`);
    const tv = tvView(state, subs);
    expect(tv).not.toHaveProperty("sticker");
    expect(JSON.stringify(tv)).not.toContain(text);
    expect(JSON.stringify(tv)).not.toContain("has it");
    const out = await env.host({ type: "breakfast.reveal" });
    expect(out.narration).not.toMatch(/sticker/i);
    ({ state, subs } = await env.st());
    expect(JSON.stringify(hostView(state, subs).script)).not.toMatch(/sticker/i);
    await serveBreakfast(env);
    ({ state, subs } = await env.st());
    expect(JSON.stringify(hostView(state, subs).script)).not.toMatch(/sticker/i);
    await env.host({ type: "breakfast.continue" });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).sticker.step).toBe(`${assignee.name} is on it now. Say nothing.`);
    await env.host({ type: "goto.roundtable" });
    ({ state, subs } = await env.st());
    expect(playerView(state, subs, assignee.id).sideMission).toMatchObject({ mine: true });
    expect(playerView(state, subs, other.id).sideMission).toMatchObject({ mine: false });
    hv = hostView(state, subs);
    expect(hv.sticker.step).toBe(SIDE_MISSIONS[0].hostText);
    await env.host({ type: "rt.openVoting" });
    ({ state, subs } = await env.st());
    expect(playerView(state, subs, assignee.id).sideMission).toBeNull();
    expect(playerView(state, subs, other.id).sideMission).toBeNull();
    expect(hostView(state, subs).sticker).toMatchObject({ live: false, step: null, assignee: null });
  });

  it("shows nothing to a ghost Traitor", async () => {
    const env = await toRound2();
    const { state, subs } = await env.st();
    const other = aliveTraitors(state).find((p) => p.id !== state.side!.assignee)!;
    const g = structuredClone(state);
    const ghost = g.players.find((p) => p.id === other.id)!;
    ghost.status = "banished";
    ghost.out = { r: 1, how: "banished" };
    expect(playerView(g, subs, other.id).sideMission).toBeNull();
  });

  it("murders an alive Faithful in round 2 discussion, once a round", async () => {
    const env = await toRound2();
    await serveBreakfast(env);
    let { state } = await env.st();
    const f = aliveFaithful(state)[0];
    const t = state.side!.assignee;
    await expect(env.host({ type: "sticker.murder", pid: f.id })).rejects.toThrow();
    await env.host({ type: "breakfast.continue" });
    await env.host({ type: "goto.roundtable" });
    // The error must never hint at a role, so a Traitor target is accepted the same way (the Traitors
    // would never choose one of their own; this only covers a host mistake).
    const err = await env.host({ type: "sticker.murder", pid: "nobody" }).catch((e: Error) => e.message);
    expect(err).not.toMatch(/Faithful|Traitor/);
    const out = await env.host({ type: "sticker.murder", pid: f.id });
    expect(out.narration).toContain(f.name);
    let subs;
    ({ state, subs } = await env.st());
    const p = state.players.find((x) => x.id === f.id)!;
    expect(p.status).toBe("murdered");
    expect(p.out).toEqual({ r: 2, how: "sticker" });
    expect(state.side).toMatchObject({ round: 2, used: true });
    expect(hostView(state, subs).log.at(-1)!.t).toBe(`Murdered in plain sight: ${f.name}.`);
    const f2 = aliveFaithful(state)[0];
    await expect(env.host({ type: "sticker.murder", pid: f2.id })).rejects.toThrow(/already happened/);
    expect(playerView(state, subs, t).sideMission).toBeNull();
  });

  it("runs the toast in round 3, for a different Traitor, with its own murder", async () => {
    const env = await toRound2();
    const r2 = (await env.st()).state.side!.assignee;
    await toRound3(env);
    let { state, subs } = await env.st();
    expect(state.round).toBe(3);
    expect(state.side).toMatchObject({ round: 3, used: false });
    const assignee = state.players.find((p) => p.id === state.side!.assignee)!;
    expect(assignee.id).not.toBe(r2);
    expect(assignee.role).toBe("traitor");
    expect(assignee.status).toBe("alive");
    const toast = SIDE_MISSIONS[1];
    expect(toast.name).toBe("The toast");
    expect(playerView(state, subs, assignee.id).sideMission).toEqual({ mine: true, round: 3, text: toast.traitorText, holder: null });
    const other = aliveTraitors(state).find((p) => p.id !== assignee.id)!;
    expect(playerView(state, subs, other.id).sideMission).toMatchObject({ mine: false, round: 3, holder: assignee.name });
    expect(playerView(state, subs, other.id).sideMission!.text).toContain("to the Faithful");
    expect(hostView(state, subs).sticker).toMatchObject({ live: true, name: "The toast", assignee: { id: assignee.id } });
    expect(JSON.stringify(tvView(state, subs))).not.toContain(toast.traitorText);
    const out = await env.host({ type: "breakfast.reveal" });
    expect(out.narration).not.toMatch(/toast/i);
    await serveBreakfast(env);
    await env.host({ type: "breakfast.continue" });
    await env.host({ type: "goto.roundtable" });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).sticker.step).toBe(toast.hostText);
    const f = aliveFaithful(state)[0];
    const res = await env.host({ type: "sticker.murder", pid: f.id });
    expect(res.narration).toBe(`Murdered in plain sight: ${f.name}.`);
    ({ state } = await env.st());
    expect(state.players.find((p) => p.id === f.id)!.out).toEqual({ r: 3, how: "sticker" });
    await expect(env.host({ type: "sticker.murder", pid: aliveFaithful(state)[0].id })).rejects.toThrow(/already happened/);
  });

  it("never hands round 3 to round 2's Traitor while another is alive, and does when only one is left", () => {
    const g = newGame("g", NAMES, cryptoRng);
    g.players.forEach((p, i) => (p.role = i < 3 ? "traitor" : "faithful"));
    g.phase = "play";
    g.round = 2;
    g.step = "night";
    const [t1, t2, t3] = g.players;
    g.side = { round: 2, assignee: t1.id, used: true };
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const out = applyHost(g, emptySubs(), { type: "night.seal", force: true }, cryptoRng).state;
      expect(out.round).toBe(3);
      expect(out.side).toMatchObject({ round: 3, used: false });
      expect(out.side!.assignee).not.toBe(t1.id);
      seen.add(out.side!.assignee);
    }
    expect([...seen].sort()).toEqual([t2.id, t3.id].sort());
    t2.status = "banished";
    t3.status = "banished";
    expect(applyHost(g, emptySubs(), { type: "night.seal", force: true }, cryptoRng).state.side).toMatchObject({ round: 3, assignee: t1.id });
  });

  it("moves to another Traitor when its Traitor is signed out", async () => {
    const env = await toRound2();
    const before = (await env.st()).state.side!.assignee;
    await env.host({ type: "player.signOut", pid: before });
    const { state } = await env.st();
    const now = state.players.find((p) => p.id === state.side!.assignee)!;
    expect(now.id).not.toBe(before);
    expect(now).toMatchObject({ role: "traitor", status: "alive" });
  });

  it("hands out a side mission under way in a game saved before assignees existed", async () => {
    const env = await toRound2();
    const raw = structuredClone((await env.st()).state) as GameState & { stickerUsed?: boolean };
    delete (raw as Partial<GameState>).side;
    raw.stickerUsed = true;
    const g = migrate(raw);
    expect(g).not.toHaveProperty("stickerUsed");
    expect(g.side).toMatchObject({ round: 2, used: true });
    expect(g.players.find((p) => p.id === g.side!.assignee)).toMatchObject({ role: "traitor", status: "alive" });
  });

  it("refuses the side mission murder outside rounds 2 and 3", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    const { state } = await env.st();
    await expect(env.host({ type: "sticker.murder", pid: aliveFaithful(state)[0].id })).rejects.toThrow(/round 2 or 3/);
  });
});

describe("Shield at night", () => {
  async function toNight(seed = 7, settings: Record<string, unknown> = {}) {
    const env = await started(seed, settings);
    await env.host({ type: "goto.roundtable" });
    const { state } = await env.st();
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    expect((await env.st()).state.step).toBe("night");
    return env;
  }

  it("refuses a Traitor's pick of a Shield holder", async () => {
    const env = await toNight();
    const { state } = await env.st();
    const [x, y, z] = aliveFaithful(state);
    await env.host({ type: "token.give", kind: "shield", pid: x.id });
    const t = aliveTraitors(state)[0];
    await expect(env.act(t.id, { type: "night", mode: "murder", picks: [x.id, y.id] })).rejects.toThrow(`${x.name} has a Shield tonight.`);
    await env.act(t.id, { type: "night", mode: "murder", picks: [y.id, z.id] });
  });

  it("marks Shield holders on the Traitors' night list only", async () => {
    const env = await toNight();
    let { state, subs } = await env.st();
    const [x, f] = aliveFaithful(state);
    const t = aliveTraitors(state)[0];
    const faithfulBefore = playerView(state, subs, f.id).task;
    await env.host({ type: "token.give", kind: "shield", pid: x.id });
    ({ state, subs } = await env.st());
    const tv = playerView(state, subs, t.id).task;
    if (tv.kind !== "night") throw new Error("expected night");
    // Still on the list, marked and not pickable.
    expect(tv.targets.map((p) => p.id)).toContain(x.id);
    expect(tv.shielded).toEqual([x.id]);
    const fv = playerView(state, subs, f.id).task;
    if (fv.kind !== "night") throw new Error("expected night");
    expect(fv.shielded).toBeNull();
    // A Faithful's night screen doesn't change at all when someone gets a Shield.
    expect(fv).toEqual(faithfulBefore);
  });

  it("caps the Traitors' picks at the Faithful without a Shield", async () => {
    const env = await toNight();
    const { state } = await env.st();
    const faith = aliveFaithful(state);
    for (const p of faith.slice(1)) await env.host({ type: "token.give", kind: "shield", pid: p.id });
    const { state: s2, subs } = await env.st();
    const t = aliveTraitors(s2)[0];
    const task = playerView(s2, subs, t.id).task;
    expect(task.kind === "night" && task.need).toBe(1);
    await env.act(t.id, { type: "night", mode: "murder", picks: [faith[0].id] });
  });

  it("never fills a leftover seat with a Shield holder; with none left unshielded, the seat stays empty", async () => {
    const env = await toNight();
    const { state, subs } = await env.st();
    const faith = aliveFaithful(state);
    const one = structuredClone(state);
    one.players.find((p) => p.id === faith[0].id)!.shield = true;
    for (let i = 0; i < 40; i++) {
      const out = applyHost(one, subs, { type: "night.seal", force: true }, cryptoRng).state;
      expect(out.lastNight!.murdered).toHaveLength(2);
      expect(out.lastNight!.murdered).not.toContain(faith[0].id);
      expect(out.lastNight!.saved).toEqual([]);
    }
    // Every Faithful but one holds a Shield: one murder, the other seat stays empty.
    const most = structuredClone(state);
    for (const p of most.players) if (p.role === "faithful" && p.id !== faith[0].id) p.shield = true;
    const out = applyHost(most, subs, { type: "night.seal", force: true }, cryptoRng).state;
    expect(out.lastNight).toMatchObject({ murdered: [faith[0].id], saved: [] });
    // Every Faithful holds one: nobody dies, and breakfast is quiet, not "A Shield held".
    const all = structuredClone(state);
    for (const p of all.players) if (p.role === "faithful") p.shield = true;
    const sealed = applyHost(all, subs, { type: "night.seal", force: true }, cryptoRng).state;
    expect(sealed.lastNight).toMatchObject({ murdered: [], saved: [] });
    const bf = applyHost(sealed, subs, { type: "breakfast.reveal" }, cryptoRng);
    expect(bf.narration).not.toContain("A Shield held");
    expect(bf.narration).toContain("Somehow, everyone survived the night.");
  });

  it("a full night with one shielded Faithful never murders them or says a Shield held", async () => {
    for (const seed of [3, 7, 11, 19]) {
      const env = await toNight(seed);
      const { state } = await env.st();
      const x = aliveFaithful(state)[0];
      await env.host({ type: "token.give", kind: "shield", pid: x.id });
      await playNight(env);
      const out = await env.host({ type: "breakfast.reveal" });
      const after = (await env.st()).state;
      expect(after.players.find((p) => p.id === x.id)!.status).toBe("alive");
      expect(after.lastNight!.saved).toEqual([]);
      expect(after.lastNight!.murdered).toHaveLength(2);
      expect(out.narration).not.toContain("A Shield held");
    }
  });
});

describe("second game", () => {
  it("keeps the same players, ids, codes and joins, and clears everything else", async () => {
    const env = await started();
    let { state } = await env.st();
    const before = state.players.map((p) => ({ id: p.id, code: p.code, name: p.name }));
    expect(await env.svc.join(before[0].code)).toEqual({ gid: env.gid, pid: before[0].id, sess: 0 });
    const t = aliveTraitors(state)[0];
    await env.act(t.id, { type: "note", text: "first game secret" });
    await env.host({ type: "token.give", kind: "shield", pid: before[1].id });
    await env.host({ type: "goto.roundtable" });
    await banishOne(env, aliveFaithful(state)[0].id);
    await env.host({ type: "game.rematch" });
    let subs;
    ({ state, subs } = await env.st());
    expect(state.phase).toBe("lobby");
    expect(state.players.map((p) => ({ id: p.id, code: p.code, name: p.name }))).toEqual(before);
    expect(state.players.every((p) => p.status === "alive" && p.role === "faithful" && !p.shield && !p.dagger && !p.out)).toBe(true);
    expect(state.round).toBe(1);
    expect(subs.joined[before[0].id]).toBe(true);
    expect(subs.seen).toEqual({});
    expect(await env.svc.join(before[5].code)).toEqual({ gid: env.gid, pid: before[5].id, sess: 0 });
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    ({ state, subs } = await env.st());
    expect(subs.chat).toEqual([]);
    expect(aliveTraitors(state)).toHaveLength(5);
  });
});

describe("tvView", () => {
  it("hides codes, token holders, roles and individual votes", async () => {
    const env = await started();
    let { state, subs } = await env.st();
    const [a, b, c] = aliveFaithful(state);
    await env.host({ type: "token.give", kind: "shield", pid: a.id });
    await env.host({ type: "token.give", kind: "dagger", pid: b.id });
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    await env.act(a.id, { type: "vote", target: c.id });
    ({ state, subs } = await env.st());
    const tv = tvView(state, subs);
    const text = JSON.stringify(tv);
    for (const p of state.players) expect(text).not.toContain(p.code);
    expect(text).not.toContain('"traitor"');
    expect(text).not.toContain('"shield"');
    expect(text).not.toContain('"dagger"');
    expect(tv.rt).not.toHaveProperty("voted");
    expect(tv.rt.votedCount).toBe(1);
    expect(tv.rt.voterCount).toBe(23);
    expect(tv.players.every((p) => p.role === null)).toBe(true);
    // The host sees holders by id. Roles sit only in its Allegiances panel, which the TV never gets.
    const hv = hostView(state, subs);
    expect(hv.tokens).toEqual({ shield: [a.id], dagger: b.id });
    expect(hv.issued).toEqual({ shield: 1, dagger: 1 });
    expect(hv.players.every((p) => p.role === null)).toBe(true);
    expect(hv.allegiance!.filter((p) => p.role === "traitor")).toHaveLength(5);
    expect(tv).not.toHaveProperty("allegiance");
  });
});

describe("recruitment as a setting", () => {
  it("is off by default: banishing a Traitor never opens a letter", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    const { state } = await env.st();
    await banishOne(env, aliveTraitors(state)[0].id);
    expect((await env.st()).state.recruitNext).toBe(false);
  });
});

// Type helper so a test can fake state if it needs to.
export type { GameState };

describe("request schemas", () => {
  it("accept every new host and player action", async () => {
    const { hostActionSchema, playerActionSchema } = await import("@/lib/schemas");
    const host = [
      { type: "teams.deal", count: 2 },
      { type: "teams.deal" },
      { type: "mission.rank", first: "Oak", second: "Ash" },
      { type: "player.restore", pid: "abc" },
      { type: "token.take", kind: "shield", pid: "abc" },
      { type: "trivia.start" }, { type: "trivia.next" }, { type: "trivia.advance" }, { type: "trivia.finish" },
      { type: "sticker.murder", pid: "abc" },
      { type: "game.rematch" },
      { type: "rt.continue" },
      { type: "settings.set", settings: { banishments: 2, rounds: 4 } },
    ];
    for (const a of host) expect(hostActionSchema.safeParse(a).success).toBe(true);
    expect(playerActionSchema.safeParse({ type: "trivia.answer", qid: "q1", choice: 2 }).success).toBe(true);
    expect(playerActionSchema.safeParse({ type: "trivia.answer", qid: "q1", choice: 4 }).success).toBe(false);
    expect(hostActionSchema.safeParse({ type: "mission.winTeam", teamName: "Oak", potAmount: 5 }).success).toBe(false);
    expect(hostActionSchema.safeParse({ type: "pot.add", amount: 5 }).success).toBe(false);
  });
});

describe("joining by code", () => {
  it("normalizes typed and pasted codes", async () => {
    const { normalizeCode } = await import("@/lib/join");
    expect(normalizeCode(" k7q-mx ")).toBe("K7QMX");
    expect(normalizeCode("")).toBe("");
  });

  it("signs a guest in with a normalized code and refuses a wrong one", async () => {
    const env = await setup();
    const { state } = await env.st();
    const p = state.players[0];
    const { normalizeCode } = await import("@/lib/join");
    expect(await env.svc.join(normalizeCode(p.code.toLowerCase()))).toEqual({ gid: env.gid, pid: p.id, sess: 0 });
    expect(await env.svc.join("ZZZZZ")).toBeNull();
    expect((await env.st()).subs.joined[p.id]).toBe(true);
  });
});

describe("host-driven timer", () => {
  it("sets, starts, pauses and resumes, and the TV and host see the same clock", async () => {
    const env = await started();
    await env.host({ type: "timer.set", seconds: 60 }, T0);
    let { state, subs } = await env.st();
    expect(hostView(state, subs).timer).toEqual({ running: false, endsAt: null, remainingMs: 60_000 });
    await env.host({ type: "timer.toggle" }, T0 + 1000);
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).timer).toEqual({ running: true, endsAt: T0 + 61_000, remainingMs: 60_000 });
    expect(tvView(state, subs).timer).toEqual(hostView(state, subs).timer);
    await env.host({ type: "timer.toggle" }, T0 + 11_000);
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).timer).toEqual({ running: false, endsAt: null, remainingMs: 50_000 });
    await env.host({ type: "timer.toggle" }, T0 + 20_000);
    ({ state } = await env.st());
    expect(state.timer).toEqual({ running: true, endsAt: T0 + 70_000, remainingMs: 50_000 });
    // Pausing after it ran out holds at zero.
    await env.host({ type: "timer.toggle" }, T0 + 99_000);
    ({ state } = await env.st());
    expect(state.timer).toEqual({ running: false, endsAt: null, remainingMs: 0 });
    await expect(env.host({ type: "timer.toggle" }, T0 + 100_000)).rejects.toThrow(/Set the timer/);
  });

  it("presets the discussion clock at the Round Table and clears it when the table ends", async () => {
    const env = await started();
    await env.host({ type: "timer.set", seconds: 240 });
    await env.host({ type: "goto.roundtable" });
    let { state } = await env.st();
    expect(state.timer).toEqual({ running: false, endsAt: null, remainingMs: state.settings.discussion * 60_000 });
    const [a, b] = aliveFaithful(state);
    await banishTwo(env, a.id, b.id);
    ({ state } = await env.st());
    expect(state.step).toBe("night");
    expect(state.timer).toBeNull();
  });

  it("clamps the timer and accepts it in the request schema", async () => {
    const { hostActionSchema } = await import("@/lib/schemas");
    expect(hostActionSchema.safeParse({ type: "timer.set", seconds: 240 }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "timer.toggle" }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "timer.set", seconds: -1 }).success).toBe(false);
    const env = await started();
    await env.host({ type: "timer.set", seconds: 999_999 });
    expect((await env.st()).state.timer?.remainingMs).toBe(3600_000);
  });
});

describe("game-over chat highlights", () => {
  it("shows the Traitors' chat to the room only once the game is over", async () => {
    const env = await started(3, { traitors: 1, banishments: 1 }, ["A", "B", "C", "D", "E", "F"]);
    let { state, subs } = await env.st();
    const t = aliveTraitors(state)[0];
    await env.act(t.id, { type: "note", text: "Nobody suspects a thing." });
    ({ state, subs } = await env.st());
    expect(tvView(state, subs).final).toBeNull();
    expect(JSON.stringify(tvView(state, subs))).not.toContain("Nobody suspects");
    await env.host({ type: "goto.roundtable" });
    await banishOne(env, t.id);
    ({ state, subs } = await env.st());
    expect(state.phase).toBe("over");
    expect(tvView(state, subs).final?.chat).toEqual([{ from: t.name, text: "Nobody suspects a thing." }]);
    expect(playerView(state, subs, aliveFaithful(state)[0].id).final?.chat).toHaveLength(1);
  });
});

describe("allegiance reveal timing", () => {
  it("keeps a banished player's role off every screen until the host reveals it", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    let { state, subs } = await env.st();
    const t = aliveTraitors(state)[0];
    await env.host({ type: "rt.openVoting" });
    for (const p of alive(state)) if (p.id !== t.id) await env.act(p.id, { type: "vote", target: t.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state, subs } = await env.st());
    expect(state.rt.stage).toBe("banished");
    const viewer = aliveFaithful(state)[0].id;
    for (const v of [tvView(state, subs), hostView(state, subs), playerView(state, subs, viewer)])
      expect(v.players.find((p) => p.id === t.id)?.role).toBeNull();
    await env.host({ type: "rt.revealRole" });
    ({ state, subs } = await env.st());
    expect(tvView(state, subs).players.find((p) => p.id === t.id)?.role).toBe("traitor");
  });
});
