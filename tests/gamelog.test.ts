import { describe, expect, it, vi } from "vitest";
import { alive, aliveFaithful, migrate } from "@/lib/engine";
import { GAMELOG_KEY, GAMELOG_SHOWN, parseRecord, type GameLogRecord } from "@/lib/gamelog";
import { createGameSchema } from "@/lib/schemas";
import { Service } from "@/lib/service";
import { MemoryStore } from "@/lib/store";
import type { GameState, HostAction, PlayerAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const T0 = 1_000_000;
const HOST = "Zebulon Hostworth";
const FIVE = ["Ann", "Ben", "Cat", "Dev", "Eve"];

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

async function setup(opts: { selfJoin?: boolean; names?: string[]; store?: MemoryStore; settings?: Record<string, unknown> } = {}) {
  const store = opts.store ?? new MemoryStore();
  const svc = new Service(store);
  const rng = seeded(3);
  const names = opts.selfJoin ? [] : (opts.names ?? FIVE);
  await svc.createGame(
    { slug: "party", hostName: `  ${HOST} `, names, settings: { title: "Sam's Birthday", ...(opts.selfJoin ? { selfJoin: true } : {}), ...opts.settings } },
    rng, T0,
  );
  const gid = "party";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const act = (pid: string, a: PlayerAction, now = T0) => svc.playerAction(gid, pid, a, now);
  const log = async () => {
    const all = await store.hgetall(GAMELOG_KEY);
    return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, JSON.parse(v) as GameLogRecord]));
  };
  const rec = async (createdAt = T0) => (await log())[`party:${createdAt}`];
  return { store, svc, rng, gid, st, host, act, log, rec };
}
type Env = Awaited<ReturnType<typeof setup>>;

async function voteOut(env: Env, targetId: string, now = T0) {
  await env.host({ type: "rt.openVoting" }, now);
  const { state } = await env.st();
  for (const p of alive(state)) if (p.id !== targetId) await env.act(p.id, { type: "vote", target: targetId }, now);
  await env.host({ type: "rt.closeVoting" }, now);
  await env.host({ type: "rt.revealAll" }, now);
  await env.host({ type: "rt.banish" }, now);
}

/** Five players, one Traitor, the Fire lit after the first banishment. */
async function toFire(env: Env, now = T0) {
  await env.host({ type: "settings.set", settings: { traitors: 1, endgameAt: 15, banishments: 1 } }, now);
  await env.host({ type: "deal" }, now);
  await env.host({ type: "start" }, now);
  await env.host({ type: "begin" }, now);
  await env.host({ type: "goto.roundtable" }, now);
  await voteOut(env, aliveFaithful((await env.st()).state)[0].id, now);
  await env.host({ type: "rt.revealRole" }, now);
  await env.host({ type: "rt.continue" }, now);
  expect((await env.st()).state.step).toBe("fire");
}

/** A store whose game-log writes always fail, and every other write works. */
class BrokenLog extends MemoryStore {
  override async hset(k: string, f: string, v: string) {
    if (k === GAMELOG_KEY) throw new Error("log down");
    return super.hset(k, f, v);
  }
  override async hsetNx(k: string, f: string, v: string) {
    if (k === GAMELOG_KEY) throw new Error("log down");
    return super.hsetNx(k, f, v);
  }
}

describe("the game log", () => {
  it("records a new game with its host and how guests get in", async () => {
    const env = await setup();
    const r = await env.rec();
    expect(r).toMatchObject({
      slug: "party", title: "Sam's Birthday", host: HOST, createdAt: T0, joinMode: "names", players: 5,
      startedAt: null, finishedAt: null, lastActiveAt: T0, closedAt: null,
    });
    expect(Object.keys(await env.log())).toEqual([`party:${T0}`]);
    const open = await setup({ selfJoin: true });
    expect((await open.rec()).joinMode).toBe("signin");
    expect((await open.rec()).players).toBe(0);
  });

  it("keeps the host name on the game, trimmed", async () => {
    const { st } = await setup();
    expect((await st()).state.hostName).toBe(HOST);
  });

  it("moves lastActiveAt on every host action", async () => {
    const env = await setup();
    await env.host({ type: "settings.set", settings: { traitors: 1 } }, T0 + 60_000);
    expect((await env.rec()).lastActiveAt).toBe(T0 + 60_000);
  });

  it("counts a guest who signs up at the door, and never writes a guest's name", async () => {
    const env = await setup({ selfJoin: true });
    await env.svc.register(env.gid, "Maya Quillfeather", env.rng);
    await env.svc.register(env.gid, "Ben", env.rng);
    expect((await env.rec()).players).toBe(2);
    const raw = JSON.stringify(await env.store.hgetall(GAMELOG_KEY));
    expect(raw).not.toContain("Maya");
    expect(raw).not.toContain("Quillfeather");
  });

  it("keeps the peak headcount when the host signs a guest out", async () => {
    const env = await setup();
    const pid = (await env.st()).state.players[0].id;
    await env.host({ type: "player.signOut", pid });
    expect((await env.st()).state.players).toHaveLength(4);
    expect((await env.rec()).players).toBe(5);
  });

  it("sets startedAt once, when the game first leaves the lobby", async () => {
    const env = await setup();
    await env.host({ type: "settings.set", settings: { traitors: 1 } }, T0 + 1000);
    expect((await env.rec()).startedAt).toBeNull();
    await env.host({ type: "deal" }, T0 + 2000);
    expect((await env.rec()).startedAt).toBe(T0 + 2000);
    await env.host({ type: "start" }, T0 + 3000);
    await env.host({ type: "begin" }, T0 + 4000);
    expect((await env.rec()).startedAt).toBe(T0 + 2000);
  });

  it("keeps startedAt when the host undoes back into the lobby", async () => {
    const env = await setup({ settings: { traitors: 1 } });
    await env.host({ type: "deal" }, T0 + 2000);
    await env.host({ type: "undo" }, T0 + 3000);
    expect((await env.st()).state.phase).toBe("lobby");
    const r = await env.rec();
    expect(r.startedAt).toBe(T0 + 2000);
    expect(r.lastActiveAt).toBe(T0 + 3000);
  });

  it("sets finishedAt once, when the game reaches its end", async () => {
    const env = await setup();
    await toFire(env, T0 + 1000);
    expect((await env.rec()).finishedAt).toBeNull();
    await env.host({ type: "fire.verdict", force: true, absentCountAs: "end" }, T0 + 5000);
    expect((await env.st()).state.phase).toBe("over");
    expect((await env.rec()).finishedAt).toBe(T0 + 5000);
    await env.host({ type: "game.rematch" }, T0 + 9000);
    const r = await env.rec();
    expect(r.finishedAt).toBe(T0 + 5000);
    expect(r.startedAt).toBe(T0 + 1000);
    expect(r.lastActiveAt).toBe(T0 + 9000);
    // The rematch is the same run: same record, same host.
    expect((await env.st()).state.hostName).toBe(HOST);
    expect(Object.keys(await env.log())).toEqual([`party:${T0}`]);
  });

  it("sets closedAt when the host closes the game", async () => {
    const env = await setup();
    vi.useFakeTimers({ now: T0 + 7000, toFake: ["Date"] });
    try {
      await env.svc.deleteGame(env.gid);
    } finally {
      vi.useRealTimers();
    }
    const r = await env.rec();
    expect(r.closedAt).toBe(T0 + 7000);
    expect(r.lastActiveAt).toBe(T0 + 7000);
    expect(r.host).toBe(HOST);
  });

  it("starts a new record on a host-screen reset, keeping the host, and marks the old run closed", async () => {
    const env = await setup();
    await env.svc.resetGame(env.gid, FIVE, env.rng, T0 + 50_000);
    expect((await env.st()).state.hostName).toBe(HOST);
    const old = await env.rec(T0);
    const fresh = await env.rec(T0 + 50_000);
    expect(old.closedAt).toBe(T0 + 50_000);
    expect(fresh).toMatchObject({ host: HOST, createdAt: T0 + 50_000, closedAt: null, startedAt: null });
  });

  it("never lets a failing log write fail the game", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const env = await setup({ store: new BrokenLog() });
      await env.host({ type: "settings.set", settings: { traitors: 1 } });
      await env.host({ type: "deal" });
      expect((await env.st()).state.phase).toBe("reveal");
      const open = await setup({ selfJoin: true, store: new BrokenLog() });
      await open.svc.register(open.gid, "Maya", open.rng);
      expect(await open.svc.deleteGame(open.gid)).toBe(true);
      expect(err).toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });

  it("logs a game saved before host names and createdAt existed, on its host's next action", async () => {
    const env = await setup();
    const raw = JSON.parse((await env.store.get("g:party:state"))!) as GameState;
    delete raw.createdAt;
    delete raw.hostName;
    delete raw.startedAt;
    delete raw.finishedAt;
    delete raw.peakPlayers;
    await env.store.set("g:party:state", JSON.stringify(raw));
    await env.host({ type: "settings.set", settings: { traitors: 1 } }, T0 + 1000);
    const r = (await env.log())["party:0"];
    expect(r).toMatchObject({ slug: "party", host: "", createdAt: 0, players: 5, lastActiveAt: T0 + 1000, joinMode: "names" });
  });
});

describe("the host name stays off every guest screen", () => {
  it("is in no player view and no TV view", async () => {
    const env = await setup({ settings: { traitors: 1 } });
    for (const step of ["lobby", "deal", "start", "begin"] as const) {
      if (step !== "lobby") await env.host({ type: step });
      const { state, subs } = await env.st();
      expect(JSON.stringify(tvView(state, subs))).not.toContain("Zebulon");
      for (const p of state.players) expect(JSON.stringify(playerView(state, subs, p.id))).not.toContain("Zebulon");
      // The host screen doesn't need it either.
      expect(JSON.stringify(hostView(state, subs))).not.toContain("Zebulon");
    }
  });
});

describe("the create request", () => {
  const base = { slug: "party", names: [] as string[] };
  it("needs the host's name, 1 to 40 characters after trimming", () => {
    expect(() => createGameSchema.parse(base)).toThrow();
    expect(() => createGameSchema.parse({ ...base, hostName: "   " })).toThrow();
    expect(() => createGameSchema.parse({ ...base, hostName: "x".repeat(41) })).toThrow();
    expect(createGameSchema.parse({ ...base, hostName: `  ${"x".repeat(40)}  ` }).hostName).toBe("x".repeat(40));
    expect(createGameSchema.parse({ ...base, hostName: " Sam " }).hostName).toBe("Sam");
  });

  it("is refused by the service without a host name", async () => {
    const svc = new Service(new MemoryStore());
    await expect(svc.createGame({ slug: "party", hostName: "  ", names: FIVE }, seeded(), T0)).rejects.toThrow(/your name/i);
  });
});

describe("old saved games", () => {
  it("migrate leaves a game with no host name or createdAt alone", () => {
    const g = migrate(JSON.parse(JSON.stringify({ ...newState(), hostName: undefined, createdAt: undefined })) as GameState);
    expect(g.hostName).toBeUndefined();
    expect(g.createdAt).toBeUndefined();
  });
});

describe("the catch-up for games already running", () => {
  async function world() {
    const store = new MemoryStore();
    const svc = new Service(store);
    const rng = seeded(9);
    await svc.createGame({ slug: "alpha", hostName: "Ann", names: FIVE }, rng, T0);
    await svc.createGame({ slug: "beta", hostName: "Ben", names: [], settings: { selfJoin: true } }, rng, T0 + 1);
    // Games from before the log: no record, no host name, one with no createdAt.
    await store.del(GAMELOG_KEY);
    const beta = JSON.parse((await store.get("g:beta:state"))!) as GameState;
    delete beta.createdAt;
    delete beta.hostName;
    await store.set("g:beta:state", JSON.stringify(beta));
    // Another app's keys, and junk that looks like ours.
    await store.set("g:other-app:state", JSON.stringify({ hello: "world" }));
    await store.set("g:broken:state", "{not json");
    await store.set("g:mismatch:state", (await store.get("g:alpha:state"))!);
    await store.set("g:a:b:state", (await store.get("g:alpha:state"))!);
    await store.set("session:xyz", "secret");
    await store.hset("g:alpha:codes", "ABCDE", "p1");
    return { store, svc };
  }

  it("logs every valid game and skips foreign or malformed keys", async () => {
    const { store, svc } = await world();
    const out = await svc.catchUpLog(T0 + 99);
    expect(out).toEqual({ added: 2 });
    const log = await store.hgetall(GAMELOG_KEY);
    expect(Object.keys(log).sort()).toEqual(["alpha:1000000", "beta:0"]);
    expect(JSON.parse(log["alpha:1000000"])).toMatchObject({ slug: "alpha", host: "Ann", joinMode: "names", players: 5 });
    expect(JSON.parse(log["beta:0"])).toMatchObject({ slug: "beta", host: "", joinMode: "signin", createdAt: 0 });
    // Game keys are only read.
    expect(await store.get("g:other-app:state")).toBe(JSON.stringify({ hello: "world" }));
    expect(await store.get("g:broken:state")).toBe("{not json");
  });

  it("is safe to run twice, and never overwrites a record the game already wrote", async () => {
    const { store, svc } = await world();
    await svc.hostAction("alpha", { type: "settings.set", settings: { traitors: 1 } }, seeded(), T0 + 500);
    const before = (await store.hgetall(GAMELOG_KEY))["alpha:1000000"];
    expect((await svc.catchUpLog(T0 + 900)).added).toBe(1);
    expect((await svc.catchUpLog(T0 + 901)).added).toBe(0);
    const after = await store.hgetall(GAMELOG_KEY);
    expect(after["alpha:1000000"]).toBe(before);
    expect(Object.keys(after)).toHaveLength(2);
  });
});

describe("reading the log", () => {
  it("lists newest first, with Live, Ended, and Expired", async () => {
    const store = new MemoryStore();
    const svc = new Service(store);
    const rng = seeded(4);
    await svc.createGame({ slug: "live-one", hostName: "Ann", names: FIVE }, rng, T0);
    await svc.createGame({ slug: "closed-one", hostName: "Ben", names: FIVE }, rng, T0 + 10);
    await svc.createGame({ slug: "gone-one", hostName: "Ann", names: FIVE }, rng, T0 + 20);
    await svc.deleteGame("closed-one");
    // A game whose keys ran out.
    await store.del("g:gone-one:state");
    const { rows } = await svc.gameLog();
    expect(rows.map((r) => [r.slug, r.status])).toEqual([
      ["gone-one", "Expired"],
      ["closed-one", "Ended"],
      ["live-one", "Live"],
    ]);
  });

  it("calls a reset game's earlier run Ended, not Live", async () => {
    const store = new MemoryStore();
    const svc = new Service(store);
    const rng = seeded(4);
    await svc.createGame({ slug: "party", hostName: "Ann", names: FIVE }, rng, T0);
    await svc.resetGame("party", FIVE, rng, T0 + 100);
    const { rows } = await svc.gameLog();
    expect(rows.map((r) => [r.createdAt, r.status])).toEqual([
      [T0 + 100, "Live"],
      [T0, "Ended"],
    ]);
  });

  it("reads liveness for every row in one round trip", async () => {
    const store = new MemoryStore();
    const svc = new Service(store);
    const rng = seeded(4);
    for (const slug of ["one-a", "two-b", "three-c"]) await svc.createGame({ slug, hostName: "Ann", names: FIVE }, rng, T0);
    const mget = vi.spyOn(store, "mget");
    const get = vi.spyOn(store, "get");
    await svc.gameLog();
    expect(mget).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
  });

});

function newState(): GameState {
  return {
    id: "old", hostPin: "123456", phase: "lobby", settings: { rounds: 3 } as GameState["settings"], players: [], round: 1, step: "mission",
    missionId: null, usedMissions: [], rt: { banishedIds: [], pending: [] } as unknown as GameState["rt"], inFireLoop: false, fireId: "f",
    fireMsg: null, lastNight: null, breakfastRevealed: 0, offer: null, recruitNext: false, winner: null, suspectTotals: {}, traitorNotes: [],
    log: [], teams: [], missionWinner: null, issued: { shield: 0, dagger: 0 }, trivia: null, side: null,
  };
}

describe("a rematch", () => {
  it("keeps the run's createdAt, host, startedAt and peak, and stays one log field", async () => {
    const env = await setup();
    const pid = (await env.st()).state.players[0].id;
    await toFire(env, T0 + 1000);
    await env.host({ type: "player.signOut", pid }, T0 + 2000);
    await env.host({ type: "fire.verdict", force: true, absentCountAs: "end" }, T0 + 5000);
    await env.host({ type: "game.rematch" }, T0 + 9000);
    const { state } = await env.st();
    expect(state.createdAt).toBe(T0);
    expect(state.hostName).toBe(HOST);
    expect(state.startedAt).toBe(T0 + 1000);
    expect(state.players).toHaveLength(4);
    expect(state.peakPlayers).toBe(5);
    expect(await env.rec()).toMatchObject({ createdAt: T0, host: HOST, startedAt: T0 + 1000, players: 5 });
    expect(Object.keys(await env.log())).toEqual([`party:${T0}`]);
  });
});

describe("starting a new game from the host screen", () => {
  it("is allowed 20 times an hour for one game, and the 21st changes nothing", async () => {
    const env = await setup();
    for (let i = 1; i <= 20; i++) await env.svc.resetGame(env.gid, FIVE, env.rng, T0 + i * 1000);
    const before = await env.store.get("g:party:state");
    const logBefore = await env.store.hgetall(GAMELOG_KEY);
    expect(Object.keys(logBefore)).toHaveLength(21);
    await expect(env.svc.resetGame(env.gid, FIVE, env.rng, T0 + 21_000)).rejects.toThrow("That's a lot of new games for one hour. Try again later.");
    expect(await env.store.get("g:party:state")).toBe(before);
    expect(await env.store.hgetall(GAMELOG_KEY)).toEqual(logBefore);
  });

  it("counts each game on its own", async () => {
    const store = new MemoryStore();
    const svc = new Service(store);
    const rng = seeded(5);
    await svc.createGame({ slug: "one-a", hostName: "Ann", names: FIVE }, rng, T0);
    await svc.createGame({ slug: "two-b", hostName: "Ben", names: FIVE }, rng, T0);
    for (let i = 1; i <= 20; i++) await svc.resetGame("one-a", FIVE, rng, T0 + i);
    await expect(svc.resetGame("two-b", FIVE, rng, T0 + 99)).resolves.toBeTruthy();
  });
});

describe("catch-up's record", () => {
  it("has no last-active time until the host acts", async () => {
    const store = new MemoryStore();
    const svc = new Service(store);
    await svc.createGame({ slug: "alpha", hostName: "Ann", names: FIVE }, seeded(), T0);
    await store.del(GAMELOG_KEY);
    await svc.catchUpLog(T0 + 99);
    const raw = JSON.parse((await store.hgetall(GAMELOG_KEY))[`alpha:${T0}`]) as GameLogRecord;
    expect(raw.lastActiveAt).toBeNull();
    expect((await svc.gameLog(T0 + 100)).rows[0].lastActiveAt).toBeNull();
    await svc.hostAction("alpha", { type: "settings.set", settings: { traitors: 1 } }, seeded(), T0 + 500);
    expect(JSON.parse((await store.hgetall(GAMELOG_KEY))[`alpha:${T0}`]).lastActiveAt).toBe(T0 + 500);
  });
});

describe("parsing a stored record", () => {
  const good: GameLogRecord = {
    slug: "party", title: "Night", host: "Ann", createdAt: T0, joinMode: "names", players: 5,
    startedAt: T0 + 1, finishedAt: null, lastActiveAt: T0 + 2, closedAt: null,
  };
  const with_ = (patch: Record<string, unknown>) => JSON.stringify({ ...good, ...patch });
  const without = (field: keyof GameLogRecord) => {
    const r: Record<string, unknown> = { ...good };
    delete r[field];
    return JSON.stringify(r);
  };

  it("accepts a good record, and keeps only the fields it knows", () => {
    expect(parseRecord(with_({ extra: "x" }))).toEqual(good);
  });

  it("drops anything that isn't a JSON object", () => {
    for (const raw of ["{nope", "null", "5", '"text"', "[]", "[1,2]"]) expect(parseRecord(raw)).toBeNull();
  });

  it("drops a record whose slug isn't a game address", () => {
    for (const slug of [undefined, 5, "", "ab", "Party", "a:b:c", "x".repeat(30), "<script>"]) expect(parseRecord(with_({ slug }))).toBeNull();
    expect(parseRecord(without("slug"))).toBeNull();
  });

  it("reads a missing title or host as empty, and drops a non-string one", () => {
    expect(parseRecord(without("title"))?.title).toBe("");
    expect(parseRecord(without("host"))?.host).toBe("");
    for (const v of [5, null, {}, ["Ann"], true]) {
      expect(parseRecord(with_({ title: v }))).toBeNull();
      expect(parseRecord(with_({ host: v }))).toBeNull();
    }
  });

  it("drops a record with any other way guests get in", () => {
    for (const joinMode of [undefined, "", "open", 1, null]) expect(parseRecord(with_({ joinMode }))).toBeNull();
    expect(parseRecord(with_({ joinMode: "signin" }))?.joinMode).toBe("signin");
  });

  it("reads a player count that isn't a whole number of zero or more as 0", () => {
    for (const players of [undefined, -1, 2.5, "5", null, {}, 1e300]) expect(parseRecord(with_({ players }))?.players).toBe(0);
    expect(parseRecord(with_({ players: 0 }))?.players).toBe(0);
    expect(parseRecord(with_({ players: 40 }))?.players).toBe(40);
  });

  it("reads a bad started, finished, last-active or closed time as null", () => {
    for (const field of ["startedAt", "finishedAt", "lastActiveAt", "closedAt"] as const) {
      for (const v of ["123", -1, 8.64e15 + 1, 1e300, {}, true]) expect(parseRecord(with_({ [field]: v }))?.[field]).toBeNull();
      expect(parseRecord(without(field))?.[field]).toBeNull();
      expect(parseRecord(with_({ [field]: 0 }))?.[field]).toBe(0);
      expect(parseRecord(with_({ [field]: 8.64e15 }))?.[field]).toBe(8.64e15);
    }
  });

  it("drops a record whose createdAt is bad", () => {
    for (const createdAt of [undefined, null, "123", -1, 8.64e15 + 1, 1e300, {}]) expect(parseRecord(with_({ createdAt }))).toBeNull();
    expect(parseRecord(with_({ createdAt: 0 }))?.createdAt).toBe(0);
  });
});

describe("the log page's rows", () => {
  const record = (i: number, extra: Partial<GameLogRecord> = {}): GameLogRecord => ({
    slug: `game-${i}`, title: "", host: i % 3 ? `Host ${i % 7}` : "", createdAt: T0 + i * 1000, joinMode: "names", players: 3,
    startedAt: null, finishedAt: null, lastActiveAt: T0 + i * 1000, closedAt: null, ...extra,
  });

  it("shows the latest 500 runs, newest first, and reads liveness for only those", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 520; i++) await store.hset(GAMELOG_KEY, `game-${i}:${T0 + i * 1000}`, JSON.stringify(record(i)));
    await store.hset(GAMELOG_KEY, "junk", "{nope");
    const mget = vi.spyOn(store, "mget");
    const log = await new Service(store).gameLog(T0 + 600_000);
    expect(GAMELOG_SHOWN).toBe(500);
    expect(log.rows).toHaveLength(500);
    expect(log.total).toBe(520);
    expect(log.rows[0].slug).toBe("game-519");
    expect(log.rows[499].slug).toBe("game-20");
    expect(mget).toHaveBeenCalledTimes(1);
    expect(mget.mock.calls[0][0]).toHaveLength(500);
    expect(mget.mock.calls[0][0][0]).toBe("g:game-519:state");
  });

  it("counts the summary over every run, not just the ones shown", async () => {
    const store = new MemoryStore();
    const DAY = 24 * 3600 * 1000;
    const now = T0 + 600 * DAY;
    for (let i = 0; i < 510; i++) {
      const createdAt = i < 10 ? now - 1000 - i : T0 + i;
      await store.hset(GAMELOG_KEY, `game-${i}:${createdAt}`, JSON.stringify(record(i, { createdAt, host: i < 505 ? "Ann" : `Other ${i}` })));
    }
    const log = await new Service(store).gameLog(now);
    expect(log.total).toBe(510);
    expect(log.recent).toBe(10);
    expect(log.hosts).toBe(6);
  });

  it("is empty with no games", async () => {
    expect(await new Service(new MemoryStore()).gameLog()).toEqual({ rows: [], total: 0, recent: 0, hosts: 0 });
  });
});
