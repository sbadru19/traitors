import { describe, expect, it } from "vitest";
import { welcomeTitle } from "@/lib/content";
const WELCOME_TITLE = welcomeTitle("Traitors");
import { applyHost, GameError, validatePlayer } from "@/lib/engine";
import { hostActionSchema } from "@/lib/schemas";
import { Service } from "@/lib/service";
import { MemoryStore } from "@/lib/store";
import type { HostAction, PlayerAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const NAMES = Array.from({ length: 23 }, (_, i) => `Guest ${i + 1}`);
const T0 = 1_000_000;

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

async function setup(seed = 7) {
  const svc = new Service(new MemoryStore());
  const rng = seeded(seed);
  await svc.createGame({ hostName: "Sam", slug: "game1", names: NAMES, settings: { traitors: 5 } }, rng, T0);
  const gid = "game1";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const act = (pid: string, a: PlayerAction, now = T0) => svc.playerAction(gid, pid, a, now);
  const phone = async (pid: string) => {
    const d = (await svc.load(gid, undefined, pid))!;
    return playerView(d.state, d.subs, pid);
  };
  return { svc, gid, st, host, act, phone, rng };
}

/** Dealt and started: the TV is on the welcome. */
async function welcomed(seed = 7) {
  const env = await setup(seed);
  await env.host({ type: "deal" });
  await env.host({ type: "start" });
  return env;
}

describe("the welcome briefing", () => {
  it("start puts the game on the welcome, round 1, roles dealt", async () => {
    const env = await welcomed();
    const { state } = await env.st();
    expect(state.phase).toBe("welcome");
    expect(state.round).toBe(1);
    expect(state.step).toBe("mission");
    expect(state.players.filter((p) => p.role === "traitor")).toHaveLength(state.settings.traitors);
  });

  it("begin moves the game to round 1's mission", async () => {
    const env = await welcomed();
    await env.host({ type: "begin" });
    const { state } = await env.st();
    expect(state.phase).toBe("play");
    expect(state.round).toBe(1);
    expect(state.step).toBe("mission");
    // The game then runs as it always has.
    await env.host({ type: "mission.pick", id: "flipcup" });
    await env.host({ type: "goto.roundtable" });
    expect((await env.st()).state.step).toBe("roundtable");
  });

  it("refuses begin in every other phase", async () => {
    const env = await setup();
    await expect(env.host({ type: "begin" })).rejects.toThrow(GameError);
    await env.host({ type: "deal" });
    await expect(env.host({ type: "begin" })).rejects.toThrow(GameError);
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    await expect(env.host({ type: "begin" })).rejects.toThrow(GameError);
    const { state, subs } = await env.st();
    expect(() => applyHost({ ...structuredClone(state), phase: "over" }, subs, { type: "begin" })).toThrow(GameError);
  });

  it("refuses start once the welcome is up", async () => {
    const env = await welcomed();
    await expect(env.host({ type: "start" })).rejects.toThrow(GameError);
  });

  it("accepts begin in the host action schema", () => {
    expect(hostActionSchema.safeParse({ type: "begin" }).success).toBe(true);
  });

  it("blocks game actions while the welcome is up", async () => {
    const env = await welcomed();
    const { state, subs } = await env.st();
    const [a, b] = state.players;
    for (const x of [{ type: "mission.pick", id: "flipcup" }, { type: "goto.roundtable" }, { type: "token.give", kind: "shield", pid: a.id }] as HostAction[])
      expect(() => applyHost(state, subs, x)).toThrow(GameError);
    for (const x of [{ type: "vote", target: b.id }, { type: "night", mode: "suspect", picks: [b.id] }, { type: "fire", choice: "end" }, { type: "note", text: "hi" }, { type: "ghost", picks: [] }] as PlayerAction[])
      expect(() => validatePlayer(state, subs, a.id, x)).toThrow(GameError);
    // The seal stays available: a guest who hasn't looked yet still can.
    expect(validatePlayer(state, subs, a.id, { type: "seen" })).toEqual({ kind: "seen" });
  });

  it("undo from round 1 returns to the welcome, and from the welcome to the roles", async () => {
    const env = await welcomed();
    await env.host({ type: "begin" });
    await env.host({ type: "undo" });
    expect((await env.st()).state.phase).toBe("welcome");
    await env.host({ type: "undo" });
    expect((await env.st()).state.phase).toBe("reveal");
  });

  it("names the begin action on the host's Undo button", async () => {
    const env = await welcomed();
    await env.host({ type: "begin" });
    const { state, subs } = await env.st();
    expect(hostView(state, subs).undoLabel).toBe("Undo: Begin round 1");
  });

  it("gives the host the read-aloud cue for the welcome", async () => {
    const env = await welcomed();
    const { state, subs } = await env.st();
    const h = hostView(state, subs);
    expect(h.stage).toBe("welcome");
    expect(h.script).toEqual({
      title: "Read aloud",
      lines: ["The welcome is on the TV. Walk the room through it, then begin round 1."],
      cue: null,
    });
    expect(h.allegiance).toHaveLength(NAMES.length);
  });

  it("sends the TV the welcome with the settings for the flow, and no roles", async () => {
    const env = await welcomed();
    const { state, subs } = await env.st();
    const tv = tvView(state, subs);
    expect(tv.phase).toBe("welcome");
    expect(tv.stage).toBe("welcome");
    expect(tv.settings).toMatchObject({ rounds: 3, banishments: 2, murders: 2 });
    expect(tv.players.every((p) => p.role === null)).toBe(true);
    expect("allegiance" in tv).toBe(false);
    expect(JSON.stringify(tv)).not.toMatch(/"(traitor|faithful)"/);
    expect(WELCOME_TITLE).toBe("Welcome to Traitors");
  });

  it("gives a Traitor and a Faithful the same quiet waiting card", async () => {
    const env = await welcomed();
    const { state } = await env.st();
    const t = state.players.find((p) => p.role === "traitor")!;
    const f = state.players.find((p) => p.role === "faithful")!;
    const tv = await env.phone(t.id);
    const fv = await env.phone(f.id);
    expect(tv.task).toEqual(fv.task);
    expect(tv.task).toEqual({ kind: "wait", title: "Welcome", msg: "Look at the TV. The game starts in a moment." });
    expect(tv.phase).toBe("welcome");
    expect(tv.notes).toEqual(fv.notes);
    expect(tv.mission).toBeNull();
    expect(fv.mission).toBeNull();
    expect(tv.sideMission).toBeNull();
    expect(tv.myTeam).toEqual(fv.myTeam);
  });
});
