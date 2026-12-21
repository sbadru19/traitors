import { describe, expect, it } from "vitest";
import { alive, aliveFaithful, aliveTraitors, GameError } from "@/lib/engine";
import { pollMe } from "@/lib/poll";
import { hostActionSchema, playerActionSchema } from "@/lib/schemas";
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

async function started(seed = 7, settings: Record<string, unknown> = {}, names = NAMES) {
  const store = new MemoryStore();
  const svc = new Service(store);
  const rng = seeded(seed);
  await svc.createGame({ hostName: "Sam", slug: "game1", names: names, settings: { traitors: 5 } }, rng, T0);
  const gid = "game1";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const act = (pid: string, a: PlayerAction, now = T0) => svc.playerAction(gid, pid, a, now);
  /** What this player's phone is sent: the load includes only their own notes. */
  const phone = async (pid: string) => {
    const d = (await svc.load(gid, undefined, pid))!;
    return playerView(d.state, d.subs, pid);
  };
  if (Object.keys(settings).length) await host({ type: "settings.set", settings });
  await host({ type: "deal" });
  await host({ type: "start" });
  await host({ type: "begin" });
  return { svc, gid, st, host, act, phone, rng, store };
}
type Env = Awaited<ReturnType<typeof started>>;

async function banishOne(env: Env, targetId: string, open = true) {
  if (open) await env.host({ type: "rt.openVoting" });
  const { state } = await env.st();
  for (const p of alive(state)) if (p.id !== targetId) await env.act(p.id, { type: "vote", target: targetId });
  await env.act(targetId, { type: "vote", target: alive(state).find((p) => p.id !== targetId)!.id });
  await env.host({ type: "rt.closeVoting" });
  await env.host({ type: "rt.revealAll" });
  await env.host({ type: "rt.banish" });
  await env.host({ type: "rt.revealRole" });
  await env.host({ type: "rt.continue" });
}

/* ---------------- notes ---------------- */

describe("notes panel", () => {
  it("keeps a Faithful's note on their own phone and nowhere else", async () => {
    const env = await started();
    const { state } = await env.st();
    const [f, f2] = aliveFaithful(state);
    const t = aliveTraitors(state)[0];
    await env.act(f.id, { type: "note", text: "  Guest 3 keeps glancing at the pie  " });

    const mine = await env.phone(f.id);
    expect(mine.notes).toEqual({ lines: [{ from: f.name, mine: true, text: "Guest 3 keeps glancing at the pie", ts: T0 }] });

    const secret = "glancing at the pie";
    expect(JSON.stringify(await env.phone(f2.id))).not.toContain(secret);
    expect(JSON.stringify(await env.phone(t.id))).not.toContain(secret);
    const { state: s2, subs } = await env.st();
    expect(JSON.stringify(hostView(s2, subs))).not.toContain(secret);
    expect(JSON.stringify(tvView(s2, subs))).not.toContain(secret);
    // Not even in the full subs a host or TV load works from.
    expect(JSON.stringify(subs)).not.toContain(secret);
  });

  it("routes a Traitor's note to the shared Traitor thread", async () => {
    const env = await started();
    const { state } = await env.st();
    const [t, t2] = aliveTraitors(state);
    const f = aliveFaithful(state)[0];
    await env.act(t.id, { type: "note", text: "meet me by the pie" });
    expect((await env.phone(t2.id)).notes!.lines).toEqual([{ from: t.name, mine: false, text: "meet me by the pie", ts: T0 }]);
    expect((await env.phone(t.id)).notes!.lines[0].mine).toBe(true);
    expect(JSON.stringify(await env.phone(f.id))).not.toContain("meet me by the pie");
    expect((await env.st()).subs.chat).toHaveLength(1);
  });

  it("gives Faithful and Traitor phones the same shape", async () => {
    const env = await started();
    const { state } = await env.st();
    const t = aliveTraitors(state)[0];
    const f = aliveFaithful(state)[0];
    const fe = await env.phone(f.id);
    const te = await env.phone(t.id);
    expect(fe.notes).toEqual({ lines: [] });
    expect(te.notes).toEqual({ lines: [] });
    await env.act(f.id, { type: "note", text: "a" });
    await env.act(t.id, { type: "note", text: "b" });
    const fv = await env.phone(f.id);
    const tv = await env.phone(t.id);
    expect(Object.keys(fv.notes!).sort()).toEqual(Object.keys(tv.notes!).sort());
    expect(Object.keys(fv.notes!.lines[0]).sort()).toEqual(Object.keys(tv.notes!.lines[0]).sort());
    expect("chat" in fv).toBe(false);
    expect("chat" in tv).toBe(false);
  });

  it("has no notes for ghosts or before play, and rejects their notes", async () => {
    const env = await started();
    const { state } = await env.st();
    const f = aliveFaithful(state)[0];
    await env.host({ type: "goto.roundtable" });
    await banishOne(env, f.id);
    expect((await env.phone(f.id)).notes).toBeNull();
    await expect(env.act(f.id, { type: "note", text: "boo" })).rejects.toThrow(GameError);
  });

  it("caps a notepad at 200 lines, keeping the newest", async () => {
    const env = await started();
    const f = aliveFaithful((await env.st()).state)[0];
    for (let i = 0; i < 205; i++) await env.act(f.id, { type: "note", text: `line ${i}` });
    const lines = (await env.phone(f.id)).notes!.lines;
    expect(lines).toHaveLength(200);
    expect(lines[0].text).toBe("line 5");
    expect(lines[199].text).toBe("line 204");
  });

  it("moves only the writer's poll version, and both kinds of phone get the same version format", async () => {
    const env = await started();
    const { state } = await env.st();
    const t = aliveTraitors(state)[0];
    const [f, f2] = aliveFaithful(state);
    const sess = (pid: string) => ({ g: env.gid, p: pid, s: 0 });
    const t0 = await pollMe(env.svc, sess(t.id), "-1");
    const f0 = await pollMe(env.svc, sess(f.id), "-1");
    const g0 = await pollMe(env.svc, sess(f2.id), "-1");
    expect(String(t0.body.v)).toMatch(/^\d+\.[\w-]+$/);
    expect(String(f0.body.v)).toMatch(/^\d+\.[\w-]+$/);
    const ver = await env.svc.version(env.gid);
    await env.act(f.id, { type: "note", text: "hmm" });
    expect(await env.svc.version(env.gid)).toBe(ver);
    expect((await pollMe(env.svc, sess(t.id), String(t0.body.v))).body.same).toBe(true);
    expect((await pollMe(env.svc, sess(f2.id), String(g0.body.v))).body.same).toBe(true);
    const f1 = await pollMe(env.svc, sess(f.id), String(f0.body.v));
    expect(f1.body.same).toBeUndefined();
    expect((f1.body.view as ReturnType<typeof playerView>).notes!.lines[0].text).toBe("hmm");
  });

  it("gives every phone its own version tag, so two Traitors can't match theirs", async () => {
    const env = await started();
    const { state } = await env.st();
    const [t, t2] = aliveTraitors(state);
    const sess = (pid: string) => ({ g: env.gid, p: pid, s: 0 });
    const tag = async (pid: string) => String((await pollMe(env.svc, sess(pid), "-1")).body.v).split(".")[1];
    expect(await tag(t.id)).not.toBe(await tag(t2.id));
  });

  it("clears notepads on a second game and on a new game", async () => {
    const env = await started();
    const f = aliveFaithful((await env.st()).state)[0];
    await env.act(f.id, { type: "note", text: "first game" });
    await env.host({ type: "game.rematch" });
    await env.host({ type: "deal" });
    await env.host({ type: "start" });
    await env.host({ type: "begin" });
    expect((await env.phone(f.id)).notes!.lines).toEqual([]);
    await env.act(f.id, { type: "note", text: "second game" });
    await env.svc.resetGame(env.gid, ["A", "B", "C", "D", "E", "F"], env.rng, T0 + 60_000);
    expect(await env.store.lrange(`g:${env.gid}:notes:${f.id}`)).toEqual([]);
  });

  it("drops the chat action from the phone's schema and accepts note", () => {
    expect(playerActionSchema.safeParse({ type: "chat", text: "hi" }).success).toBe(false);
    expect(playerActionSchema.safeParse({ type: "note", text: "hi" }).success).toBe(true);
  });

  it("still shows the Traitors' chat highlights at game over", async () => {
    const env = await started(3, { traitors: 1, banishments: 1 }, ["A", "B", "C", "D", "E", "F"]);
    let { state, subs } = await env.st();
    const t = aliveTraitors(state)[0];
    const f = aliveFaithful(state)[0];
    await env.act(t.id, { type: "note", text: "Nobody suspects a thing." });
    await env.act(f.id, { type: "note", text: "private hunch" });
    await env.host({ type: "goto.roundtable" });
    await banishOne(env, t.id);
    ({ state, subs } = await env.st());
    expect(state.phase).toBe("over");
    expect(tvView(state, subs).final?.chat).toEqual([{ from: t.name, text: "Nobody suspects a thing." }]);
    expect(JSON.stringify(tvView(state, subs))).not.toContain("private hunch");
  });
});

/* ---------------- undo ---------------- */

describe("host undo", () => {
  it("undoes a banishment: the player is alive again and the votes are back on the table", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    const target = aliveFaithful((await env.st()).state)[0];
    await env.host({ type: "rt.openVoting" });
    const { state } = await env.st();
    for (const p of alive(state)) if (p.id !== target.id) await env.act(p.id, { type: "vote", target: target.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    let { state: s1, subs } = await env.st();
    expect(s1.players.find((p) => p.id === target.id)!.status).toBe("banished");
    expect(hostView(s1, subs).canUndo).toBe(true);
    expect(hostView(s1, subs).undoLabel).toBe("Undo: Banish");
    const v0 = await env.svc.version(env.gid);
    const out = await env.host({ type: "undo" });
    expect(out.narration).toBe("Undone.");
    expect(await env.svc.version(env.gid)).toBeGreaterThan(v0);
    ({ state: s1, subs } = await env.st());
    expect(s1.players.find((p) => p.id === target.id)!.status).toBe("alive");
    expect(s1.rt.stage).toBe("revealing");
    expect(s1.rev).toBeGreaterThan(state.rev!);
    expect(hostView(s1, subs).undoLabel).toBe("Undo: Reveal all votes");
  });

  it("undoes sealing the night: round and step come back", async () => {
    const env = await started();
    const { state } = await env.st();
    await env.host({ type: "goto.roundtable" });
    const [a, b] = aliveFaithful(state);
    // One vote sends both out, one ceremony after the other.
    await env.host({ type: "rt.openVoting" });
    const rest = alive(state).filter((p) => p.id !== a.id && p.id !== b.id);
    for (const [i, p] of rest.entries()) await env.act(p.id, { type: "vote", target: i % 2 ? b.id : a.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    for (let i = 0; i < 2; i++) {
      await env.host({ type: "rt.revealRole" });
      await env.host({ type: "rt.continue" });
    }
    let s = (await env.st()).state;
    expect(s.step).toBe("night");
    const round = s.round;
    await env.host({ type: "night.seal", force: true });
    s = (await env.st()).state;
    expect(s.step).toBe("breakfast");
    expect(s.round).toBe(round + 1);
    expect(hostView(s, (await env.st()).subs).undoLabel).toBe("Undo: Seal the night");
    await env.host({ type: "undo" });
    s = (await env.st()).state;
    expect(s.step).toBe("night");
    expect(s.round).toBe(round);
  });

  it("keeps only the last 20 snapshots", async () => {
    const env = await started();
    const ids = ["trivia", "flipcup", "charades"];
    for (let i = 0; i < 21; i++) await env.host({ type: "mission.pick", id: ids[i % 3] });
    expect(await env.store.lrange(`g:${env.gid}:history`)).toHaveLength(20);
    const { state, subs } = await env.st();
    expect(state.usedMissions).toHaveLength(3);
    for (let i = 0; i < 20; i++) await env.host({ type: "undo" });
    expect((await env.st()).state.usedMissions).toEqual(["trivia"]);
    expect(hostView((await env.st()).state, subs).canUndo).toBe(false);
    await expect(env.host({ type: "undo" })).rejects.toThrow(GameError);
  });

  it("fails cleanly with nothing to undo", async () => {
    const env = await started();
    // deal and start were undoable; a second game wipes the history.
    await env.host({ type: "game.rematch" });
    const before = await env.st();
    expect(hostView(before.state, before.subs).canUndo).toBe(false);
    expect(hostView(before.state, before.subs).undoLabel).toBe("");
    await expect(env.host({ type: "undo" })).rejects.toThrow("Nothing to undo.");
    const after = await env.st();
    expect(after.state).toEqual(before.state);
  });

  it("skips timer taps, sign-outs and new codes, and never brings back an old code", async () => {
    const env = await started();
    await env.host({ type: "mission.pick", id: "flipcup" });
    const n = (await env.store.lrange(`g:${env.gid}:history`)).length;
    await env.host({ type: "timer.set", seconds: 60 });
    await env.host({ type: "timer.toggle" });
    const [p, q] = (await env.st()).state.players;
    await env.host({ type: "player.regenerateCode", pid: p.id });
    await env.host({ type: "player.signOut", pid: q.id });
    expect(await env.store.lrange(`g:${env.gid}:history`)).toHaveLength(n);
    const now = (await env.st()).state.players[0];
    expect(now.code).not.toBe(p.code);
    expect(hostView((await env.st()).state, (await env.st()).subs).undoLabel).toBe("Undo: Pick the mission");
    await env.host({ type: "undo" });
    const { state } = await env.st();
    expect(state.missionId).toBeNull();
    expect(state.players[0].code).toBe(now.code);
    expect(state.players[0].sess).toBe(now.sess);
    // The signed-out guest stays out.
    expect(state.players[1].status).toBe("left");
    expect(await env.svc.join(p.code)).toBeNull();
    expect(await env.svc.join(now.code)).toMatchObject({ pid: p.id });
    expect(await env.svc.join(q.code)).toEqual({ left: true });
  });

  it("keeps undo off the TV and accepts it in the schema", async () => {
    const env = await started();
    const { state, subs } = await env.st();
    const tv = tvView(state, subs) as Record<string, unknown>;
    expect("canUndo" in tv).toBe(false);
    expect("undoLabel" in tv).toBe(false);
    expect(hostActionSchema.safeParse({ type: "undo" }).success).toBe(true);
  });
});
