import { describe, expect, it } from "vitest";
import { SONGS, songCue } from "@/lib/content";
import { alive, chunkGroups, tuneDraw, tuneScores, tuneShieldWinners, TUNE_CYCLES } from "@/lib/engine";
import { missionsFor } from "@/lib/packs";
import { hostActionSchema } from "@/lib/schemas";
import { MISSION_LINES, TUNE_CLOSE } from "@/lib/script";
import { Service } from "@/lib/service";
import { MemoryStore } from "@/lib/store";
import type { GameState, HostAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const T0 = 1_000_000;
const names = (n: number) => Array.from({ length: n }, (_, i) => `Guest ${String(i + 1).padStart(2, "0")}`);

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

/** A pack 2 game in round 1's Mission, with Name That Tune picked. `ghosts` are murdered before the start. */
async function tune(opts: { players?: number; ghosts?: number; start?: boolean; seed?: number } = {}) {
  const store = new MemoryStore();
  const svc = new Service(store);
  const rng = seeded(opts.seed ?? 7);
  await svc.createGame({ hostName: "Sam", slug: "game1", names: names(opts.players ?? 12), settings: { traitors: 5 } }, rng);
  const gid = "game1";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const put = async (g: GameState) => store.set(`g:${gid}:state`, JSON.stringify(g));
  await host({ type: "settings.set", settings: { missions: ["trivia", "headsup", "tune"], sideMissions: ["highfive", "errand"], traitors: 2 } });
  await host({ type: "deal" });
  await host({ type: "start" });
  await host({ type: "begin" });
  if (opts.ghosts) {
    const { state } = await st();
    for (const p of state.players.slice(-opts.ghosts)) {
      p.status = "murdered";
      p.out = { r: 1, how: "murdered" };
    }
    await put(state);
  }
  await host({ type: "mission.pick", id: "tune" });
  if (opts.start !== false) await host({ type: "tune.start" });
  const ids = async () => alive((await st()).state).map((p) => p.id);
  /** The group up now. */
  const up = async () => {
    const t = (await st()).state.tune!;
    return t.groups[t.results.length];
  };
  /** Score a song and move on, as the host does with two taps. */
  const play = async (pid: string | null) => {
    await host({ type: "tune.score", pid });
    await host({ type: "tune.next" });
  };
  return { svc, store, gid, st, host, put, ids, up, play, rng };
}

const shieldHolders = (g: GameState) => g.players.filter((p) => p.shield).map((p) => p.id).sort();
const daggerHolder = (g: GameState) => g.players.find((p) => p.dagger)?.id ?? null;

describe("Name That Tune: content", () => {
  it("is on offer when the host picks it", () => {
    const settings = { missions: ["trivia", "headsup", "tune"], sideMissions: [], watcher: "" };
    expect(missionsFor(settings).map((m) => m.id)).toEqual(["trivia", "headsup", "tune"]);
    expect(missionsFor(settings)[2]).toMatchObject({
      id: "tune",
      name: "Name That Tune",
      mins: 10,
      reward: "The top three scores each get a Shield, and everyone tied for first does too. One more player gets the Dagger.",
      how: "Three names on the TV, one song on the speaker. First of the three to shout it scores. Everyone goes four times. Last cycle counts double.",
    });
    expect(missionsFor({ missions: ["trivia", "flipcup", "charades"], sideMissions: [], watcher: "" }).some((m) => m.id === "tune")).toBe(false);
  });

  it("has 24 songs in play order, and a cue past the list", () => {
    expect(SONGS).toHaveLength(24);
    expect(songCue(0)).toBe("Song 1: Mr. Brightside, The Killers");
    expect(songCue(1)).toBe("Song 2: Kal Ho Naa Ho (title track)");
    expect(songCue(23)).toBe("Song 24: Tunak Tunak Tun, Daler Mehndi");
    expect(songCue(24)).toBe("Song 25: your pick");
  });

  it("the host reads the rules once, and the close at the end", () => {
    const rules = MISSION_LINES.tune.join(" ");
    for (const bit of ["17 seconds", "double", "four"]) expect(rules).toContain(bit);
    expect(TUNE_CLOSE).toMatch(/tied for first/);
    expect(TUNE_CLOSE).toMatch(/Dagger/);
  });

  it("parses its host actions", () => {
    for (const type of ["tune.start", "tune.next", "tune.undo", "tune.end"]) expect(hostActionSchema.safeParse({ type }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "tune.score", pid: "abc" }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "tune.score", pid: null }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "tune.score" }).success).toBe(false);
  });
});

describe("Name That Tune: the draw", () => {
  it("chunks into threes; a remainder of 1 makes a four, a remainder of 2 makes two fours", () => {
    const sizes = (n: number) => chunkGroups(Array.from({ length: n }, (_, i) => String(i))).map((g) => g.length);
    expect(sizes(3)).toEqual([3]);
    expect(sizes(4)).toEqual([4]);
    expect(sizes(6)).toEqual([3, 3]);
    expect(sizes(7)).toEqual([3, 4]);
    expect(sizes(8)).toEqual([4, 4]);
    expect(sizes(12)).toEqual([3, 3, 3, 3]);
    expect(sizes(13)).toEqual([3, 3, 3, 4]);
    expect(sizes(14)).toEqual([3, 3, 4, 4]);
    expect(sizes(20)).toEqual([3, 3, 3, 3, 4, 4]);
    // Five can't make two fours: one group of five.
    expect(sizes(5)).toEqual([5]);
  });

  it("every player appears exactly four times, once a cycle, for every room size", () => {
    for (let n = 3; n <= 20; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const { groups, cycles } = tuneDraw(ids, seeded(n));
      expect(groups).toHaveLength(cycles.length);
      for (const id of ids) {
        const where = groups.flatMap((g, i) => (g.includes(id) ? [cycles[i]] : []));
        expect(where, `${id} of ${n}`).toEqual([1, 2, 3, 4]);
      }
      expect(Math.max(...cycles)).toBe(TUNE_CYCLES);
    }
  });

  it("starts from the alive players only, and ghosts never appear", async () => {
    const env = await tune({ ghosts: 2 });
    const { state } = await env.st();
    const t = state.tune!;
    const ids = await env.ids();
    expect(ids).toHaveLength(10);
    const all = t.groups.flat();
    expect(all).toHaveLength(40);
    for (const id of ids) expect(all.filter((x) => x === id)).toHaveLength(4);
    for (const ghost of state.players.filter((p) => p.status !== "alive")) expect(all).not.toContain(ghost.id);
    expect(t.groups.map((g) => g.length)).toEqual([3, 3, 4, 3, 3, 4, 3, 3, 4, 3, 3, 4]);
    expect(state.missionId).toBe("tune");
  });
});

describe("Name That Tune: scoring", () => {
  it("scores 1 a song in cycles 1 to 3 and 2 in cycle 4, and refuses a name not up", async () => {
    const env = await tune();
    let { state } = await env.st();
    const t0 = state.tune!;
    expect(t0.groups).toHaveLength(16);
    const outsider = (await env.ids()).find((id) => !t0.groups[0].includes(id))!;
    await expect(env.host({ type: "tune.score", pid: outsider })).rejects.toThrow(/isn't up/);
    for (let i = 0; i < 15; i++) await env.play(t0.groups[i][0]);
    ({ state } = await env.st());
    const before = tuneScores(state.tune!);
    const last = t0.groups[15][1];
    await env.play(last);
    ({ state } = await env.st());
    expect(tuneScores(state.tune!)[last]).toBe((before[last] ?? 0) + 2);
    // Twelve songs at 1 and four at 2.
    expect(Object.values(tuneScores(state.tune!)).reduce((a, b) => a + b, 0)).toBe(12 + 8);
  });

  it("Nobody scores nothing and moves on; Undo last song takes the last result back", async () => {
    const env = await tune();
    const [a] = await env.up();
    await env.play(a);
    await env.host({ type: "tune.score", pid: null });
    let t = (await env.st()).state.tune!;
    expect(t.results).toEqual([a, null]);
    // Undo works on a result still on the TV, and on one already moved past.
    await env.host({ type: "tune.undo" });
    t = (await env.st()).state.tune!;
    expect(t.resultUp).toBe(false);
    await env.host({ type: "tune.undo" });
    t = (await env.st()).state.tune!;
    expect(t.results).toEqual([]);
    expect(tuneScores(t)).toEqual({});
    await expect(env.host({ type: "tune.undo" })).rejects.toThrow(/No song/);
  });

  it("holds each song's result until Next song, and refuses a score or a Next out of turn", async () => {
    const env = await tune();
    const [a] = await env.up();
    await expect(env.host({ type: "tune.next" })).rejects.toThrow(/Score this song first/);
    await env.host({ type: "tune.score", pid: a });
    let { state, subs } = await env.st();
    expect(state.tune!.resultUp).toBe(true);
    const h = hostView(state, subs).tune!;
    expect(h.result).toMatchObject({ song: 1, id: a, points: 1, final: false });
    expect(h.song).toBe(2);
    const tv = tvView(state, subs);
    expect(tv.tune!.result).toMatchObject({ song: 1, points: 1, final: false });
    expect(tv.tune!.result).not.toHaveProperty("id");
    for (const p of alive(state)) {
      const task = playerView(state, subs, p.id).task;
      if (task.kind !== "tune") throw new Error("not a tune task");
      expect(task.up).toBe(false);
      expect(task.names).toEqual([]);
      expect(task.result).toMatchObject({ song: 1, points: 1, mine: p.id === a });
    }
    await expect(env.host({ type: "tune.score", pid: null })).rejects.toThrow(/Next song first/);
    await env.host({ type: "tune.next" });
    ({ state, subs } = await env.st());
    expect(state.tune!.resultUp).toBe(false);
    expect(hostView(state, subs).tune!.result).toBeNull();
    expect(tvView(state, subs).tune!.result).toBeNull();
    // Nobody's result carries no points.
    await env.host({ type: "tune.score", pid: null });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).tune!.result).toMatchObject({ song: 2, id: null, name: null, points: 0 });
  });

  it("awards on Next song after the last song is scored, and then takes no more results", async () => {
    const env = await tune({ players: 6 });
    const t = (await env.st()).state.tune!;
    expect(t.groups).toHaveLength(8);
    for (const g of t.groups.slice(0, -1)) await env.play(g[0]);
    await env.host({ type: "tune.score", pid: t.groups[7][0] });
    let { state, subs } = await env.st();
    expect(state.tune!.status).toBe("running");
    expect(hostView(state, subs).tune!.result).toMatchObject({ song: 8, points: 2, final: true });
    await env.host({ type: "tune.next" });
    ({ state, subs } = await env.st());
    expect(state.tune!.status).toBe("done");
    expect(state.log.some((l) => l.t.startsWith("Name That Tune finished."))).toBe(true);
    await expect(env.host({ type: "tune.score", pid: null })).rejects.toThrow(/isn't running/);
    await expect(env.host({ type: "tune.undo" })).rejects.toThrow(/isn't running/);
  });

  it("End Name That Tune awards on what was scored, with songs left unplayed", async () => {
    const env = await tune();
    const [a] = await env.up();
    await env.play(a);
    await env.host({ type: "tune.end" });
    const { state } = await env.st();
    expect(state.tune!.status).toBe("done");
    expect(state.tune!.results).toHaveLength(1);
    expect(shieldHolders(state)).toEqual([a]);
    expect(state.tune!.shields).toEqual([a]);
    const d = daggerHolder(state);
    expect(d).not.toBeNull();
    expect(d).not.toBe(a);
  });

  it("refuses the Round Table, another mission, and a second start while it runs", async () => {
    const env = await tune();
    await expect(env.host({ type: "goto.roundtable" })).rejects.toThrow(/End Name That Tune first/);
    await expect(env.host({ type: "mission.pick", id: "trivia" })).rejects.toThrow(/Finish Name That Tune first/);
    await expect(env.host({ type: "trivia.start" })).rejects.toThrow(/Finish Name That Tune first/);
    await expect(env.host({ type: "tune.start" })).rejects.toThrow(/already running/);
    await env.host({ type: "tune.end" });
    await expect(env.host({ type: "tune.start" })).rejects.toThrow(/already run this round/);
    await env.host({ type: "goto.roundtable" });
  });
});

describe("Name That Tune: the awards", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const winners = (scores: Record<string, number>) => tuneShieldWinners(scores, ids).sort();

  it("Shields the top three", () => {
    expect(winners({ a: 5, b: 4, c: 3, d: 2, e: 1 })).toEqual(["a", "b", "c"]);
  });

  it("Shields everyone tied for first, even more than three", () => {
    expect(winners({ a: 5, b: 5, c: 5, d: 5, e: 4 })).toEqual(["a", "b", "c", "d"]);
  });

  it("fills the rest by score, and a tie at the cutoff takes everyone at that score", () => {
    expect(winners({ a: 5, b: 5, c: 3, d: 3, e: 1 })).toEqual(["a", "b", "c", "d"]);
    expect(winners({ a: 5, b: 4, c: 3, d: 3, e: 3, f: 1 })).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("never Shields a zero, and fewer than three can score", () => {
    expect(winners({ a: 2 })).toEqual(["a"]);
    expect(winners({})).toEqual([]);
    expect(winners({ a: 2, b: 1, c: 0 })).toEqual(["a", "b"]);
  });

  it("only alive players can earn a Shield", () => {
    expect(tuneShieldWinners({ a: 5, b: 4, c: 3, d: 2 }, ["b", "c", "d"]).sort()).toEqual(["b", "c", "d"]);
  });

  it("in a real game a four-way tie for first gives four Shields, and the Dagger goes to someone without one", async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const env = await tune({ seed });
      const t = (await env.st()).state.tune!;
      // Cycle 1 (four groups of three): the first of each group scores once. Four players tie on 1.
      const firsts = t.groups.slice(0, 4).map((g) => g[0]);
      for (const p of firsts) await env.play(p);
      await env.host({ type: "tune.end" });
      const { state, subs } = await env.st();
      expect(shieldHolders(state)).toEqual([...firsts].sort());
      const d = daggerHolder(state)!;
      expect(d).not.toBeNull();
      expect(firsts).not.toContain(d);
      expect(state.players.find((p) => p.id === d)!.status).toBe("alive");
      expect(hostView(state, subs).tune!.shields.map((x) => x.id).sort()).toEqual([...firsts].sort());
    }
  });

  it("no Dagger when every alive player already holds a Shield", async () => {
    const env = await tune({ players: 6 });
    const all = await env.ids();
    for (const id of all) await env.host({ type: "token.give", kind: "shield", pid: id });
    const [a] = await env.up();
    await env.play(a);
    await env.host({ type: "tune.end" });
    const { state } = await env.st();
    expect(daggerHolder(state)).toBeNull();
    expect(state.tune!.status).toBe("done");
  });
});

describe("Name That Tune: what each screen knows", () => {
  it("the TV and phones get the names up and the scores, never who holds a Shield or the Dagger", async () => {
    const env = await tune();
    const [a, b, c] = await env.up();
    await env.play(a);
    let { state, subs } = await env.st();
    const tv = tvView(state, subs);
    expect(tv.stage).toBe("tune");
    expect(tv.tune).toMatchObject({ status: "running", song: 2, total: 16, cycle: 1 });
    expect(tv.tune!.up.map((x) => x.id)).toEqual(state.tune!.groups[1]);
    expect(tv.tune!.rows[0]).toMatchObject({ id: a, score: 1 });
    expect(tv.tune).not.toHaveProperty("shields");
    expect(tv.tune).not.toHaveProperty("groups");

    const upNow = state.tune!.groups[1];
    for (const p of alive(state)) {
      const task = playerView(state, subs, p.id).task;
      expect(task.kind).toBe("tune");
      if (task.kind !== "tune") continue;
      expect(task.up).toBe(upNow.includes(p.id));
      expect(task.names).toEqual(upNow.map((id) => state.players.find((x) => x.id === id)!.name));
      expect(task.myScore).toBe(p.id === a ? 1 : 0);
    }
    void b;
    void c;

    await env.host({ type: "tune.end" });
    ({ state, subs } = await env.st());
    const holders = [...shieldHolders(state), daggerHolder(state)!];
    const tvDone = tvView(state, subs);
    expect(tvDone.tune).not.toHaveProperty("shields");
    expect(JSON.stringify(tvDone)).not.toMatch(/"shield":|"dagger":/);
    for (const p of alive(state)) {
      const v = playerView(state, subs, p.id);
      const others = v.players.filter((x) => x.id !== p.id);
      for (const o of others) expect(o).not.toHaveProperty("shield");
      expect(v.me.shield).toBe(state.players.find((x) => x.id === p.id)!.shield);
      expect(v.me.dagger).toBe(state.players.find((x) => x.id === p.id)!.dagger);
      const json = JSON.stringify({ ...v, me: null });
      expect(json).not.toMatch(/"shield":true|"dagger":true/);
    }
    expect(holders.length).toBeGreaterThan(1);
  });

  it("a guest signed out mid-mission drops off the names up", async () => {
    const env = await tune();
    const [a, b, c] = await env.up();
    await env.host({ type: "player.signOut", pid: b });
    const { state, subs } = await env.st();
    expect(tvView(state, subs).tune!.up.map((x) => x.id)).toEqual([a, c]);
    await expect(env.host({ type: "tune.score", pid: b })).rejects.toThrow(/still in the game/);
  });

  it("a ghost's phone gets the ghost screen, not the game", async () => {
    const env = await tune({ ghosts: 1 });
    const { state, subs } = await env.st();
    const ghost = state.players.find((p) => p.status !== "alive")!;
    expect(playerView(state, subs, ghost.id).task.kind).toBe("ghost");
  });

  it("before the start, phones wait and the host reads the rules", async () => {
    const env = await tune({ start: false });
    const { state, subs } = await env.st();
    const p = alive(state)[0];
    expect(playerView(state, subs, p.id).task).toMatchObject({ kind: "wait", title: "Name That Tune" });
    const script = hostView(state, subs).script!;
    for (const l of MISSION_LINES.tune) expect(script.lines).toContain(l);
    expect(script.cue).toBe("Then tap Start Name That Tune.");
  });

  it("the host sees the song cue, and the close once awarded", async () => {
    const env = await tune();
    let { state, subs } = await env.st();
    expect(hostView(state, subs).tune!.cue).toBe("Song 1: Mr. Brightside, The Killers");
    await env.host({ type: "tune.score", pid: null });
    ({ state, subs } = await env.st());
    // The next cue reads while the result is up, so the host can queue it.
    expect(hostView(state, subs).tune!.cue).toBe("Song 2: Kal Ho Naa Ho (title track)");
    await env.host({ type: "tune.next" });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).tune!.cue).toBe("Song 2: Kal Ho Naa Ho (title track)");
    await env.host({ type: "tune.end" });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).script!.lines[0]).toBe(TUNE_CLOSE);
  });

  it("the finished run stays through the Round Table's discussion", async () => {
    const env = await tune();
    await env.host({ type: "tune.end" });
    await env.host({ type: "goto.roundtable" });
    const { state, subs } = await env.st();
    expect(state.tune!.status).toBe("done");
    expect(tvView(state, subs).tune).toBeNull();
  });
});
