import { describe, expect, it } from "vitest";
import { alive, aliveTraitors, applyHost, GameError, validatePlayer } from "@/lib/engine";
import { Service } from "@/lib/service";
import { MemoryStore } from "@/lib/store";
import type { GameState, HostAction } from "@/lib/types";
import { hostView, playerView } from "@/lib/views";

const NAMES = Array.from({ length: 23 }, (_, i) => `Guest ${i + 1}`);

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

async function setup(seed = 7) {
  const svc = new Service(new MemoryStore());
  const rng = seeded(seed);
  await svc.createGame({ hostName: "Sam", slug: "game1", names: NAMES, settings: { traitors: 5 } }, rng);
  const gid = "game1";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction) => svc.hostAction(gid, a, rng);
  const act = (pid: string, a: Parameters<Service["playerAction"]>[2]) => svc.playerAction(gid, pid, a);
  return { svc, gid, st, host, act, rng };
}

/** Every breakfast reveal: one tap per victim, or one for a night nobody died. */
async function serveBreakfast(env: { st: () => Promise<{ state: GameState }>; host: (a: HostAction) => Promise<unknown> }) {
  for (;;) {
    const { state } = await env.st();
    if (state.breakfastRevealed >= Math.max(state.lastNight?.murdered.length ?? 0, 1)) return;
    await env.host({ type: "breakfast.reveal" });
  }
}

async function playNight(env: Awaited<ReturnType<typeof setup>>, opts: { recruit?: boolean; acceptOffer?: boolean } = {}) {
  const { st, act } = env;
  let { state, subs } = await st();
  for (const p of alive(state)) {
    ({ state, subs } = await st());
    let v = playerView(state, subs, p.id);
    if (v.task.kind === "offer") {
      await act(p.id, { type: "offer", accept: !!opts.acceptOffer });
      ({ state, subs } = await st());
      v = playerView(state, subs, p.id);
    }
    if (v.task.kind !== "night") throw new Error("expected night task, got " + v.task.kind);
    const t = v.task;
    if (t.traitor && opts.recruit && t.canRecruit) await act(p.id, { type: "night", mode: "recruit", picks: [t.targets[0].id], note: "pick them" });
    else if (t.traitor) await act(p.id, { type: "night", mode: "murder", picks: t.targets.slice(0, t.need).map((x) => x.id), note: "" });
    else await act(p.id, { type: "night", mode: "suspect", picks: [t.targets[0].id] });
  }
  await env.host({ type: "night.seal" });
}

async function playRoundTable(env: Awaited<ReturnType<typeof setup>>, targetId: string) {
  const { st, act, host } = env;
  await host({ type: "rt.openVoting" });
  const { state } = await st();
  for (const p of alive(state)) if (p.id !== targetId) await act(p.id, { type: "vote", target: targetId });
  const other = alive(state).find((p) => p.id !== targetId)!;
  await act(targetId, { type: "vote", target: other.id });
  await host({ type: "rt.closeVoting" });
  await host({ type: "rt.revealAll" });
  await host({ type: "rt.banish" });
  await host({ type: "rt.revealRole" });
}

describe("lobby and dealing", () => {
  // Default Traitor count is 5 per SPEC.md (was 3).
  it("gives every guest a unique 5-character code and deals 5 Traitors", async () => {
    const env = await setup();
    let { state } = await env.st();
    expect(new Set(state.players.map((p) => p.code)).size).toBe(23);
    expect(state.players.every((p) => /^[A-HJ-NP-Z2-9]{5}$/.test(p.code))).toBe(true);
    const code = state.players[0].code;
    expect(await env.svc.join(code)).toEqual({ gid: env.gid, pid: state.players[0].id, sess: 0 });
    expect(await env.svc.join("ZZZZZ0")).toBeNull();
    await env.host({ type: "deal" });
    ({ state } = await env.st());
    expect(state.players.filter((p) => p.role === "traitor")).toHaveLength(5);
    expect(state.phase).toBe("reveal");
  });

  it("keeps codes stable when the roster is edited in the lobby", async () => {
    const env = await setup();
    const before = (await env.st()).state.players;
    await env.host({ type: "roster.set", names: [...NAMES.slice(1), "Late Guest"] });
    const after = (await env.st()).state.players;
    expect(after.find((p) => p.name === "Guest 2")!.code).toBe(before.find((p) => p.name === "Guest 2")!.code);
    expect(after.some((p) => p.name === "Guest 1")).toBe(false);
    expect(await env.svc.join(before[0].code)).toBeNull();
  });
});

describe("what each screen can see", () => {
  it("never sends hidden roles to the TV or to Faithful phones", async () => {
    const env = await setup();
    await env.host({ type: "deal" });
    const { state, subs } = await env.st();
    const tv = hostView(state, subs);
    expect(tv.players.every((p) => p.role === null)).toBe(true);
    const faithful = state.players.find((p) => p.role === "faithful")!;
    const fv = playerView(state, subs, faithful.id);
    expect(fv.team).toBeNull();
    expect(fv.players.every((p) => p.role === null)).toBe(true);
    expect(JSON.stringify(fv)).not.toContain('"traitor"');
    const traitor = state.players.find((p) => p.role === "traitor")!;
    const tvw = playerView(state, subs, traitor.id);
    expect(tvw.team).toHaveLength(4); // the other 4 of the default 5 Traitors
  });

  it("keeps the Traitors' thread off Faithful phones, whose notes stay private", async () => {
    const env = await setup();
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    const { state } = await env.st();
    const f = state.players.find((p) => p.role === "faithful")!;
    const t = state.players.find((p) => p.role === "traitor")!;
    await env.act(t.id, { type: "note", text: "  meet me by the pie  " });
    await env.act(f.id, { type: "note", text: "hi" });
    const { state: s2, subs } = await env.st();
    expect(playerView(s2, subs, f.id).notes).toEqual({ lines: [] });
    expect(subs.chat).toHaveLength(1);
    expect(playerView(s2, subs, t.id).notes!.lines[0].text).toBe("meet me by the pie");
    await expect(env.act(f.id, { type: "note", text: "   " })).rejects.toThrow(GameError);
  });
});

describe("a full game", () => {
  it("runs missions, votes, murders, recruitment and the Fire of Truth to a winner", async () => {
    const env = await setup(11);
    const { host, st, act } = env;
    // Recruitment is off by default now; this test is the recruitment path, so it turns it on
    // and keeps the original 3 Traitors and one banishment per table it was written around.
    await host({ type: "settings.set", settings: { endgameAt: 12, recruitment: true, traitors: 3, banishments: 1 } });
    await host({ type: "deal" });
    let { state } = await st();
    for (const p of state.players) await act(p.id, { type: "seen" });
    await host({ type: "start" });
    await host({ type: "begin" });
    await host({ type: "mission.pick", id: "flipcup" });
    ({ state } = await st());
    const shieldHolder = state.players.find((p) => p.role === "faithful")!;
    await host({ type: "token.give", kind: "shield", pid: shieldHolder.id });
    await host({ type: "goto.roundtable" });

    // Round 1: banish a Traitor, which opens recruitment.
    const firstTraitor = aliveTraitors(state)[0];
    await playRoundTable(env, firstTraitor.id);
    ({ state } = await st());
    expect(state.rt.stage).toBe("revealed");
    expect(hostView(state, (await st()).subs).rt.banished!.role).toBe("traitor");
    await host({ type: "rt.continue" });
    ({ state } = await st());
    expect(state.recruitNext).toBe(true);
    expect(state.step).toBe("night");

    // Night 1: Traitors recruit instead of murdering.
    await playNight(env, { recruit: true });
    ({ state } = await st());
    expect(state.offer?.status).toBe("pending");
    expect(state.lastNight?.recruit).toBe(true);
    const recruit = state.offer!.target;
    await serveBreakfast(env);
    await host({ type: "breakfast.continue" });
    await host({ type: "goto.roundtable" });

    // Round 2: banish a Faithful who isn't the recruit, then the recruit accepts at night.
    ({ state } = await st());
    const victim = state.players.find((p) => p.status === "alive" && p.role === "faithful" && p.id !== recruit)!;
    await playRoundTable(env, victim.id);
    await host({ type: "rt.continue" });
    await playNight(env, { acceptOffer: true });
    ({ state } = await st());
    expect(state.players.find((p) => p.id === recruit)!.role).toBe("traitor");
    expect(state.offer?.status).toBe("accepted");
    expect(state.lastNight!.murdered.length + state.lastNight!.saved.length).toBe(2);
    expect(aliveTraitors(state)).toHaveLength(3);
    await serveBreakfast(env);
    ({ state } = await st());
    for (const id of state.lastNight!.murdered) expect(state.players.find((p) => p.id === id)!.status).toBe("murdered");

    // Keep banishing Traitors until the game ends.
    await host({ type: "breakfast.continue" });
    for (let guard = 0; guard < 30; guard++) {
      ({ state } = await st());
      if (state.phase === "over") break;
      if (state.step === "mission") await host({ type: "goto.roundtable" });
      else if (state.step === "roundtable") {
        const t = aliveTraitors(state)[0] ?? alive(state)[0];
        await playRoundTable(env, t.id);
        await host({ type: "rt.continue" });
      } else if (state.step === "night") await playNight(env);
      else if (state.step === "breakfast") {
        await serveBreakfast(env);
        await host({ type: "breakfast.continue" });
      } else if (state.step === "fire") {
        for (const p of alive(state)) await act(p.id, { type: "fire", choice: aliveTraitors(state).length ? "banish" : "end" });
        await host({ type: "fire.verdict" });
      }
    }
    ({ state } = await st());
    expect(state.phase).toBe("over");
    expect(state.winner).toBe("faithful");
    const { subs } = await st();
    const tv = hostView(state, subs);
    expect(tv.final!.traitors.length).toBe(4);
    expect(tv.players.every((p) => p.role !== null)).toBe(true);
  });

  it("re-votes on a tie with the tied players sitting out", async () => {
    const env = await setup(3);
    // One seat, so two names level on one vote each are a tie.
    await env.host({ type: "settings.set", settings: { banishments: 1 } });
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    let { state } = await env.st();
    const [a, b, c, d] = alive(state);
    await env.act(c.id, { type: "vote", target: a.id });
    await env.act(d.id, { type: "vote", target: b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state } = await env.st());
    expect(state.rt.stage).toBe("voting");
    expect(new Set(state.rt.tie)).toEqual(new Set([a.id, b.id]));
    await expect(env.act(a.id, { type: "vote", target: b.id })).rejects.toThrow(/tie/);
    await expect(env.act(c.id, { type: "vote", target: d.id })).rejects.toThrow();
    await env.act(c.id, { type: "vote", target: b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state } = await env.st());
    expect(state.rt.banishedId).toBe(b.id);
  });

  it("counts the Dagger holder's vote twice", async () => {
    const env = await setup(5);
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    let { state } = await env.st();
    const [a, b, c, d] = alive(state);
    await env.host({ type: "token.give", kind: "dagger", pid: c.id });
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    await env.act(c.id, { type: "vote", target: a.id });
    await env.act(d.id, { type: "vote", target: b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    ({ state } = await env.st());
    expect(state.rt.banishedId).toBe(a.id);
  });

  it("lets a Shield the host hands out after the Traitors lock in block that murder", async () => {
    const env = await setup(9);
    // One banishment per table keeps this test about the Shield, not the voting flow.
    await env.host({ type: "settings.set", settings: { murders: 1, banishments: 1 } });
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    let { state: g } = await env.st();
    const target = g.players.find((p) => p.role === "faithful")!;
    await env.host({ type: "goto.roundtable" });
    const other = g.players.find((p) => p.role === "faithful" && p.id !== target.id)!;
    await playRoundTable(env, other.id);
    await env.host({ type: "rt.continue" });
    ({ state: g } = await env.st());
    for (const p of alive(g)) {
      if (p.role === "traitor") await env.act(p.id, { type: "night", mode: "murder", picks: [target.id] });
      else await env.act(p.id, { type: "night", mode: "suspect", picks: [alive(g).find((x) => x.id !== p.id)!.id] });
    }
    // Traitors can't pick a Shield holder, so the old "A Shield held" path needs a Shield given after the picks.
    await env.host({ type: "token.give", kind: "shield", pid: target.id });
    await env.host({ type: "night.seal" });
    ({ state: g } = await env.st());
    expect(g.lastNight!.saved).toEqual([target.id]);
    expect(g.lastNight!.murdered).toEqual([]);
  });

  it("rejects host actions out of order and bad player choices", async () => {
    const env = await setup();
    await expect(env.host({ type: "start" })).rejects.toThrow(/Deal/);
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    const { state, subs } = await env.st();
    const t = state.players.find((p) => p.role === "traitor")!;
    const t2 = state.players.find((p) => p.role === "traitor" && p.id !== t.id)!;
    expect(() => applyHost(state, subs, { type: "night.seal" })).toThrow(/isn't night/);
    const nightState: GameState = { ...structuredClone(state), step: "night" };
    expect(() => validatePlayer(nightState, subs, t.id, { type: "night", mode: "murder", picks: [t2.id, state.players[0].id] })).toThrow();
  });
});
