import { afterEach, describe, expect, it, vi } from "vitest";
import { CHARADES_TITLES } from "@/lib/content";
import { alive, aliveFaithful, aliveTraitors, applyHost, makeCode } from "@/lib/engine";
import { hostFrom, ipBucket, playerFrom, tvFrom } from "@/lib/http";
import { joinWithCode, keyLogin, normalizeKey } from "@/lib/join";
import { pollMe, pollScreen } from "@/lib/poll";
import { hostActionSchema, loginSchema } from "@/lib/schemas";
import { Service, SignedOut } from "@/lib/service";
import { HOST_COOKIE, PLAYER_COOKIE, sign, TV_COOKIE } from "@/lib/session";
import { MemoryStore } from "@/lib/store";
import type { GameState, HostAction, PlayerAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const NAMES = Array.from({ length: 23 }, (_, i) => `Guest ${i + 1}`);
const T0 = 1_000_000;

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

async function setup(seed = 7, names = NAMES, store = new MemoryStore()) {
  const svc = new Service(store);
  const rng = seeded(seed);
  await svc.createGame({ slug: "game1", names: names, settings: { traitors: 5 } }, rng, T0);
  const gid = "game1";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const act = (pid: string, a: PlayerAction, now = T0) => svc.playerAction(gid, pid, a, now);
  return { svc, gid, st, host, act, rng, store };
}
type Env = Awaited<ReturnType<typeof setup>>;

async function started(seed = 7, settings: Record<string, unknown> = {}, names = NAMES, store?: MemoryStore) {
  const env = await setup(seed, names, store);
  if (Object.keys(settings).length) await env.host({ type: "settings.set", settings });
  await env.host({ type: "deal" });
  await env.host({ type: "start" });
  await env.host({ type: "begin" });
  return env;
}

/** Everyone but the target votes for the target; stops at the banished (pre-reveal) stage. */
/** Every breakfast reveal: one tap per victim, or one for a night nobody died. */
async function serveBreakfast(env: { st: () => Promise<{ state: GameState }>; host: (a: HostAction) => Promise<unknown> }) {
  for (;;) {
    const { state } = await env.st();
    if (state.breakfastRevealed >= Math.max(state.lastNight?.murdered.length ?? 0, 1)) return;
    await env.host({ type: "breakfast.reveal" });
  }
}

async function voteOut(env: Env, targetId: string, open = true) {
  if (open) await env.host({ type: "rt.openVoting" });
  const { state } = await env.st();
  for (const p of alive(state)) if (p.id !== targetId) await env.act(p.id, { type: "vote", target: targetId });
  await env.host({ type: "rt.closeVoting" });
  await env.host({ type: "rt.revealAll" });
  await env.host({ type: "rt.banish" });
}

const FIVE = ["Ann", "Ben", "Cat", "Dev", "Eve"];

afterEach(() => vi.restoreAllMocks());

/* ---------------- S1 ---------------- */

describe("S1: unpredictable codes", () => {
  it("makeCode defaults to the crypto RNG and never repeats across 10,000 draws", () => {
    const rand = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random must not be used");
    });
    const gv = vi.spyOn(globalThis.crypto, "getRandomValues");
    const taken = new Set<string>();
    const codes = Array.from({ length: 10_000 }, () => makeCode(undefined, taken));
    expect(new Set(codes).size).toBe(10_000);
    expect(codes.every((c) => /^[A-HJ-NP-Z2-9]{5}$/.test(c))).toBe(true);
    expect(rand).not.toHaveBeenCalled();
    expect(gv).toHaveBeenCalled();
  });

  it("creates games and runs host actions without Math.random by default", async () => {
    const rand = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random must not be used");
    });
    const svc = new Service(new MemoryStore());
    const g = await svc.createGame({ slug: "game1", names: NAMES, settings: { traitors: 5 } });
    expect(g.players).toHaveLength(23);
    await svc.hostAction(g.id, { type: "deal" });
    await svc.hostAction(g.id, { type: "start" });
    await svc.hostAction(g.id, { type: "begin" });
    await svc.hostAction(g.id, { type: "game.rematch" });
    const { state, subs } = (await svc.load(g.id))!;
    expect(() => applyHost(state, subs, { type: "deal" })).not.toThrow();
    expect(rand).not.toHaveBeenCalled();
  });
});

/* ---------------- S2 ---------------- */

describe("S2: separate host and TV sessions", () => {
  const jar = (c: Record<string, string>) => (name: string) => c[name];

  it("accepts only a host token, for one game, in the host cookie for host routes", () => {
    expect(hostFrom(jar({ [HOST_COOKIE]: sign({ host: 1, g: "game1" }) }))).toEqual({ g: "game1" });
    expect(hostFrom(jar({ [HOST_COOKIE]: sign({ host: 1 }) }))).toBeNull();
    expect(hostFrom(jar({ [HOST_COOKIE]: sign({ tv: 1, g: "game1" }) }))).toBeNull();
    expect(hostFrom(jar({ [TV_COOKIE]: sign({ host: 1, g: "game1" }) }))).toBeNull();
    expect(hostFrom(jar({ [TV_COOKIE]: sign({ tv: 1, g: "game1" }) }))).toBeNull();
    expect(hostFrom(jar({ [HOST_COOKIE]: sign({ g: "x", p: "y" }) }))).toBeNull();
    expect(hostFrom(jar({ [HOST_COOKIE]: "garbage.sig" }))).toBeNull();
    expect(hostFrom(jar({}))).toBeNull();
  });

  it("lets the TV route accept a TV token or a host token", () => {
    expect(tvFrom(jar({ [TV_COOKIE]: sign({ tv: 1, g: "game1" }) }))).toEqual({ g: "game1" });
    expect(tvFrom(jar({ [HOST_COOKIE]: sign({ host: 1, g: "g2" }) }))).toEqual({ g: "g2" });
    expect(tvFrom(jar({ [TV_COOKIE]: sign({ host: 1, g: "game1" }) }))).toBeNull();
    expect(tvFrom(jar({ [HOST_COOKIE]: sign({ tv: 1, g: "game1" }) }))).toBeNull();
    expect(tvFrom(jar({ [TV_COOKIE]: sign({ tv: 1 }) }))).toBeNull();
    expect(tvFrom(jar({ [TV_COOKIE]: sign({ g: "x", p: "y" }) }))).toBeNull();
    expect(tvFrom(jar({}))).toBeNull();
  });

  it("reads a player session only from the player cookie", () => {
    expect(playerFrom(jar({ [PLAYER_COOKIE]: sign({ g: "g", p: "p", s: 0 }) }))).toMatchObject({ g: "g", p: "p", s: 0 });
    expect(playerFrom(jar({ [PLAYER_COOKIE]: sign({ host: 1 }) }))).toBeNull();
    expect(playerFrom(jar({ [HOST_COOKIE]: sign({ g: "g", p: "p" }) }))).toBeNull();
  });

  it("takes a key, or a whole link, in the login request, and reads the role off the link", () => {
    expect(loginSchema.parse({ key: "abc" }).key).toBe("abc");
    expect(loginSchema.safeParse({ password: "x", role: "tv" }).success).toBe(false);
    expect(normalizeKey("https://traitors.example/h/abcdefghij23456789")).toEqual({ key: "abcdefghij23456789", role: "host" });
    expect(normalizeKey("https://traitors.example/t/ABCDEFGHIJ23456789?x=1")).toEqual({ key: "abcdefghij23456789", role: "tv" });
    expect(normalizeKey("  abc-def ")).toEqual({ key: "abcdef", role: null });
  });
});

/* ---------------- S3 ---------------- */

describe("S3: join rate limiting", () => {
  it("keys IPv6 by its /64 and IPv4 by address", () => {
    expect(ipBucket("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(ipBucket("2001:db8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(ipBucket("2001:0DB8:0001:0002:ffff::1")).toBe("2001:db8:1:2::/64");
    expect(ipBucket("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipBucket("::ffff:10.0.0.7")).toBe("10.0.0.7");
    expect(ipBucket("10.0.0.7")).toBe("10.0.0.7");
  });

  it("allows 40 wrong codes a minute per IP, then refuses even a right one; right codes never count", async () => {
    const env = await setup();
    const { state } = await env.st();
    const code = state.players[0].code;
    for (let i = 0; i < 60; i++) expect((await joinWithCode(code, "1.1.1.1", env.svc)).ok).toBe(true);
    for (let i = 0; i < 40; i++) expect(await joinWithCode("ZZZZZ", "1.1.1.1", env.svc)).toMatchObject({ ok: false, status: 404 });
    expect(await joinWithCode("ZZZZZ", "1.1.1.1", env.svc)).toMatchObject({ ok: false, status: 429 });
    expect(await joinWithCode(code, "1.1.1.1", env.svc)).toMatchObject({ ok: false, status: 429 });
    expect((await joinWithCode(code, "2.2.2.2", env.svc)).ok).toBe(true);
  });

  it("shares one bucket across a /64 and caps wrong codes room-wide at 300 a minute", async () => {
    const env = await setup();
    for (let i = 0; i < 40; i++) await joinWithCode("ZZZZZ", `2001:db8:1:2::${i.toString(16)}`, env.svc);
    expect(await joinWithCode("ZZZZZ", "2001:db8:1:2::ffff", env.svc)).toMatchObject({ status: 429 });
    for (let i = 0; i < 260; i++) await joinWithCode("ZZZZZ", `10.0.${i >> 8}.${i & 255}`, env.svc);
    expect(await joinWithCode("ZZZZZ", "9.9.9.9", env.svc)).toMatchObject({ status: 429 });
  });
});

describe("S3: host key limiting", () => {
  it("counts only wrong keys, 10 a minute per address, even when they arrive at once", async () => {
    const svc = new Service(new MemoryStore());
    const g = await svc.createGame({ slug: "keys", names: NAMES, settings: { traitors: 5 } }, seeded(3), T0);
    const right = `/h/${g.hostKey}`;
    for (let i = 0; i < 30; i++) expect(await keyLogin(right, "5.5.5.5", svc)).toEqual({ ok: true, gid: "keys", role: "host" });
    expect(await keyLogin(`/t/${g.tvKey}`, "5.5.5.5", svc)).toEqual({ ok: true, gid: "keys", role: "tv" });
    // A bare key opens whichever it is; a TV key never opens the host screen.
    expect(await keyLogin(g.tvKey, "5.5.5.5", svc)).toEqual({ ok: true, gid: "keys", role: "tv" });
    expect(await keyLogin(`/h/${g.tvKey}`, "5.5.5.5", svc)).toBe("wrong");
    const burst = await Promise.all(Array.from({ length: 25 }, () => keyLogin("guessguessguess", "5.5.5.5", svc)));
    expect(burst.filter((r) => r === "wrong")).toHaveLength(9);
    expect(burst.filter((r) => r === "slow")).toHaveLength(16);
    expect(await keyLogin(right, "5.5.5.5", svc)).toBe("slow");
    expect(await keyLogin(right, "6.6.6.6", svc)).toEqual({ ok: true, gid: "keys", role: "host" });
  });
});

/* ---------------- S4 ---------------- */

describe("S4: Traitor chat has its own version", () => {
  it("does not bump the game version; only Traitor phones follow the chat version", async () => {
    const env = await started();
    const { state } = await env.st();
    const t = aliveTraitors(state)[0];
    const f = aliveFaithful(state)[0];
    const sess = (pid: string) => ({ g: env.gid, p: pid, s: 0 });
    const tv0 = await pollMe(env.svc, sess(t.id), "-1");
    const fv0 = await pollMe(env.svc, sess(f.id), "-1");
    // Both carry a tag (chat for the Traitor, notepad for the Faithful), so the format reveals nothing.
    expect(String(tv0.body.v)).toMatch(/^\d+\.[\w-]+$/);
    expect(String(fv0.body.v)).toMatch(/^\d+\.[\w-]+$/);
    const ver = await env.svc.version(env.gid);
    await env.act(t.id, { type: "note", text: "psst" });
    expect(await env.svc.version(env.gid)).toBe(ver);
    expect((await pollMe(env.svc, sess(f.id), String(fv0.body.v))).body.same).toBe(true);
    const tv1 = await pollMe(env.svc, sess(t.id), String(tv0.body.v));
    expect(tv1.body.same).toBeUndefined();
    expect(tv1.body.v).not.toBe(tv0.body.v);
    // A Faithful guessing a chat version learns nothing: the tag isn't a bare counter.
    expect(String(tv1.body.v)).not.toMatch(/^\d+\.\d+$/);
  });
});

/* ---------------- S5 ---------------- */

describe("S5: no role before the allegiance reveal", () => {
  it("keeps the role out of the host and TV payloads during the banished stage", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    const t = aliveTraitors((await env.st()).state)[0];
    await voteOut(env, t.id);
    let { state, subs } = await env.st();
    expect(state.rt.stage).toBe("banished");
    // Only the generic mentions (the Traitor count setting and the deal line) may remain.
    const scrub = (o: unknown) =>
      JSON.stringify(o).replace(/"traitors":\d+/g, "").replace(/\d+ Traitors chosen in secret/g, "").replace(/"title":"Traitors"/g, "");
    // The hosts' own Allegiances panel is the one place on the host screen that knows roles.
    const { allegiance: _a, ...hostWithoutAllegiance } = hostView(state, subs);
    expect(scrub(hostWithoutAllegiance)).not.toMatch(/traitor/i);
    expect(scrub(tvView(state, subs))).not.toMatch(/traitor/i);
    expect(tvView(state, subs)).not.toHaveProperty("log");
    expect(tvView(state, subs)).not.toHaveProperty("allegiance");
    await env.host({ type: "rt.revealRole" });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).log.at(-1)!.t).toBe(`Banished: ${t.name} (Traitor).`);
  });
});

describe("Allegiances panel for the hosts", () => {
  it("is empty in the lobby, lists every role once dealt, and never reaches the TV or a phone", async () => {
    const env = await setup(7, NAMES);
    let { state, subs } = await env.st();
    expect(hostView(state, subs).allegiance).toBeNull();
    await env.host({ type: "deal" });
    ({ state, subs } = await env.st());
    const a = hostView(state, subs).allegiance!;
    expect(a).toHaveLength(state.players.length);
    expect(a.filter((p) => p.role === "traitor")).toHaveLength(state.settings.traitors);
    expect(JSON.stringify(tvView(state, subs))).not.toMatch(/allegiance/);
    for (const p of state.players) expect(JSON.stringify(playerView(state, subs, p.id))).not.toMatch(/allegiance/);
  });
});

/* ---------------- C1 ---------------- */

class BumpingStore extends MemoryStore {
  armed = false;
  async get(k: string) {
    if (this.armed && /^g:.+:state$/.test(k)) {
      this.armed = false;
      await this.incr(`ver:${k.split(":")[1]}`);
    }
    return super.get(k);
  }
}

describe("C1: version read before the state", () => {
  it("returns the version read before loading, never a later one", async () => {
    const store = new BumpingStore();
    const env = await started(7, {}, NAMES, store);
    const v0 = await env.svc.version(env.gid);
    store.armed = true;
    const data = (await env.svc.load(env.gid))!;
    expect(data.v).toBe(v0);
    expect(await env.svc.version(env.gid)).toBe(v0 + 1);

    const v1 = await env.svc.version(env.gid);
    store.armed = true;
    const host = await pollScreen(env.svc, env.gid, "host", "-1");
    expect(host.body.v).toBe(`${env.gid}:${v1}`);

    const v2 = await env.svc.version(env.gid);
    store.armed = true;
    const tv = await pollScreen(env.svc, env.gid, "tv", "-1");
    expect(tv.body.v).toBe(`${env.gid}:${v2}`);

    const v3 = await env.svc.version(env.gid);
    const f = aliveFaithful((await env.st()).state)[0];
    store.armed = true;
    const me = await pollMe(env.svc, { g: env.gid, p: f.id, s: 0 }, "-1");
    // A phone with a Notes panel gets `${v}.${tag}`; the game version part is still the one read first.
    expect(String(me.body.v).split(".")[0]).toBe(`${v3}`);
  });
});

/* ---------------- C2 / C3 ---------------- */

async function five() {
  const env = await started(3, { traitors: 1, banishments: 1 }, FIVE);
  await env.host({ type: "goto.roundtable" });
  const ps = alive((await env.st()).state);
  return { env, ps };
}

describe("C2: lots", () => {
  it("goes to lots when a tie leaves nobody to vote", async () => {
    const { env, ps } = await five();
    await env.host({ type: "rt.openVoting" });
    for (let i = 0; i < 5; i++) await env.act(ps[i].id, { type: "vote", target: ps[(i + 1) % 5].id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    const { state, subs } = await env.st();
    expect(state.rt.stage).toBe("lots");
    const task = playerView(state, subs, ps[0].id).task;
    expect(task).toMatchObject({ kind: "wait", title: "Eyes on the TV" });
    await expect(env.act(ps[0].id, { type: "vote", target: ps[1].id })).rejects.toThrow();
    await env.host({ type: "rt.drawLots" });
    expect((await env.st()).state.rt.stage).toBe("banished");
  });

  it("goes to lots on the second tie, and only allows drawing lots there", async () => {
    const { env, ps } = await five();
    const [a, b, c, d] = ps;
    await env.host({ type: "rt.openVoting" });
    await env.act(c.id, { type: "vote", target: a.id });
    await env.act(d.id, { type: "vote", target: b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    expect((await env.st()).state.rt.stage).toBe("voting");
    await expect(env.host({ type: "rt.drawLots" })).rejects.toThrow();
    await env.act(c.id, { type: "vote", target: a.id });
    await env.act(d.id, { type: "vote", target: b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    const { state } = await env.st();
    expect(state.rt.stage).toBe("lots");
    expect(new Set(state.rt.tie)).toEqual(new Set([a.id, b.id]));
    await env.host({ type: "rt.drawLots" });
    expect([a.id, b.id]).toContain((await env.st()).state.rt.banishedId);
  });

  it("closes voting with zero votes only when forced, as a tie among every candidate", async () => {
    const { env, ps } = await five();
    await env.host({ type: "rt.openVoting" });
    await expect(env.host({ type: "rt.closeVoting" })).rejects.toThrow(/Nobody has voted/);
    await env.host({ type: "rt.closeVoting", force: true });
    const { state } = await env.st();
    expect(state.rt.stage).toBe("lots");
    expect(new Set(state.rt.tie)).toEqual(new Set(ps.map((p) => p.id)));
  });
});

describe("C3: the forced Fire verdict", () => {
  async function fire() {
    const env = await started(3, { traitors: 1, endgameAt: 15, banishments: 1 }, FIVE);
    await env.host({ type: "goto.roundtable" });
    const f = aliveFaithful((await env.st()).state)[0];
    await voteOut(env, f.id);
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    const { state } = await env.st();
    expect(state.step).toBe("fire");
    return { env, ps: alive(state) };
  }

  it("refuses to drop absent voters silently", async () => {
    const { env, ps } = await fire();
    await env.act(ps[0].id, { type: "fire", choice: "end" });
    await expect(env.host({ type: "fire.verdict" })).rejects.toThrow(/still need to vote/);
    await expect(env.host({ type: "fire.verdict", force: true })).rejects.toThrow(/didn't vote/);
    await env.host({ type: "fire.verdict", force: true, absentCountAs: "banish" });
    const { state } = await env.st();
    expect(state.step).toBe("roundtable");
    expect(state.fireMsg).toBe(`${ps.length - 1} of ${ps.length} voted to banish again.`);
  });

  it("applies absentCountAs end, and allows zero votes only with both fields", async () => {
    const { env } = await fire();
    await expect(env.host({ type: "fire.verdict", force: true })).rejects.toThrow();
    await env.host({ type: "fire.verdict", force: true, absentCountAs: "end" });
    expect((await env.st()).state.phase).toBe("over");
  });

  it("ends on a majority to end, whoever is left; a tie keeps banishing", async () => {
    // Four alive (one Traitor): 3 end, 1 banish ends the game for the Traitors.
    const { env, ps } = await fire();
    expect(ps).toHaveLength(4);
    for (const [i, p] of ps.entries()) await env.act(p.id, { type: "fire", choice: i === 0 ? "banish" : "end" });
    await env.host({ type: "fire.verdict" });
    const { state } = await env.st();
    expect(state.phase).toBe("over");
    expect(state.winner).toBe("traitors");
    expect(state.log.at(-1)!.t).toMatch(/^The Traitors win/);
    expect(state.log.some((l) => l.t === "Fire of Truth: 3 of 4 voted to end the game.")).toBe(true);
  });

  it("a tie at the Fire opens a one-seat Round Table instead of ending", async () => {
    const { env, ps } = await fire();
    for (const [i, p] of ps.entries()) await env.act(p.id, { type: "fire", choice: i < 2 ? "banish" : "end" });
    await env.host({ type: "fire.verdict" });
    const { state } = await env.st();
    expect(state.step).toBe("roundtable");
    expect(state.inFireLoop).toBe(true);
    expect(state.rt.slots).toBe(1);
    expect(state.fireMsg).toBe("2 of 4 voted to banish again.");
  });

  it("Traitors equalling or outnumbering the Faithful does not end the game", async () => {
    // Five players, two Traitors. Banish a Faithful: 2 Traitors vs 2 Faithful, and the game goes on.
    const env = await started(3, { traitors: 2, endgameAt: 3, banishments: 1 }, FIVE);
    await env.host({ type: "goto.roundtable" });
    const f = aliveFaithful((await env.st()).state)[0];
    await voteOut(env, f.id);
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    const { state } = await env.st();
    expect(state.phase).toBe("play");
    expect(state.step).toBe("night");
  });

  it("accepts the new fields in the request schema", () => {
    expect(hostActionSchema.safeParse({ type: "fire.verdict", force: true, absentCountAs: "end" }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "fire.verdict", force: true, absentCountAs: "maybe" }).success).toBe(false);
    expect(hostActionSchema.safeParse({ type: "rt.closeVoting", force: true }).success).toBe(true);
  });
});

/* ---------------- C4 ---------------- */

describe("C4: double taps from two host devices", () => {
  it("rejects an action rendered from an older host revision; player activity doesn't count", async () => {
    const env = await started();
    const rev = () => env.st().then(({ state, subs }) => hostView(state, subs).rev);
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const seen = await rev();
    const [a, b] = alive((await env.st()).state);
    await env.act(a.id, { type: "vote", target: b.id });
    expect(await rev()).toBe(seen);
    await env.svc.hostAction(env.gid, { type: "rt.closeVoting" }, env.rng, T0, seen);
    await expect(env.svc.hostAction(env.gid, { type: "rt.closeVoting" }, env.rng, T0, seen)).rejects.toThrow(
      "Your screen was behind. It's refreshed now.",
    );
  });

  it("marks a mission result only once", async () => {
    const env = await started();
    await env.host({ type: "mission.pick", id: "flipcup" });
    await env.host({ type: "teams.deal", count: 2 });
    await env.host({ type: "mission.rank", first: "Oak", second: "Ash" });
    await expect(env.host({ type: "mission.rank", first: "Oak", second: "Ash" })).rejects.toThrow(/already/);
  });
});

/* ---------------- C5 ---------------- */

describe("C5: host safety actions", () => {
  it("regenerates a code and signs the old phone out", async () => {
    const env = await started();
    const p = (await env.st()).state.players[0];
    const hit = await env.svc.join(p.code);
    expect(hit).toEqual({ gid: env.gid, pid: p.id, sess: 0 });
    const s = { g: env.gid, p: p.id, s: 0 };
    expect((await pollMe(env.svc, s, "-1")).status).toBe(200);
    await env.host({ type: "player.regenerateCode", pid: p.id });
    const after = (await env.st()).state.players[0];
    expect(after.code).not.toBe(p.code);
    expect(after.id).toBe(p.id);
    expect(await env.svc.join(p.code)).toBeNull();
    expect(await env.svc.join(after.code)).toEqual({ gid: env.gid, pid: p.id, sess: 1 });
    const r = await pollMe(env.svc, s, "-1");
    expect(r.status).toBe(401);
    // A new code isn't a removal: the phone just asks for the code again.
    expect(r.body).not.toHaveProperty("message");
    await expect(env.svc.playerAction(env.gid, p.id, { type: "seen" }, T0, 0)).rejects.toBeInstanceOf(SignedOut);
    await env.svc.playerAction(env.gid, p.id, { type: "seen" }, T0, 1);
  });

  it("signs a guest out and removes them from the game for good", async () => {
    const env = await started();
    let { state, subs } = await env.st();
    const p = state.players[1];
    const s = { g: env.gid, p: p.id, s: 0 };
    const first = await pollMe(env.svc, s, "-1");
    const aliveBefore = alive(state).length;
    await env.host({ type: "token.give", kind: "shield", pid: p.id });
    await env.host({ type: "player.signOut", pid: p.id });
    ({ state, subs } = await env.st());
    const gone = state.players.find((x) => x.id === p.id)!;
    expect(gone).toMatchObject({ status: "left", shield: false, dagger: false });
    expect(alive(state)).toHaveLength(aliveBefore - 1);
    // Even a phone that was up to date gets the 401 on its next poll, with the message.
    const r = await pollMe(env.svc, s, String(first.body.v));
    expect(r.status).toBe(401);
    expect(r.body.message).toBe("You've been signed out of this game");
    // The code no longer signs anyone in.
    expect(await env.svc.join(p.code)).toEqual({ left: true });
    expect(await joinWithCode(p.code, "10.0.0.9", env.svc)).toEqual({ ok: false, status: 403, error: "You've been signed out of this game." });
    // Off every roster: host, TV, phones, Allegiances.
    const other = alive(state)[0].id;
    const hv = hostView(state, subs);
    for (const list of [hv.players, tvView(state, subs).players, playerView(state, subs, other).players, hv.allegiance!])
      expect(list.some((x) => x.id === p.id)).toBe(false);
    expect(JSON.stringify(tvView(state, subs))).not.toContain(`"${p.name}"`);
    await expect(env.svc.playerAction(env.gid, p.id, { type: "seen" }, T0, 1)).rejects.toThrow();
  });

  it("removes a guest from the lobby list, and the host can bring them back before the deal", async () => {
    const env = await setup();
    let { state, subs } = await env.st();
    const p = state.players[3];
    await env.host({ type: "player.signOut", pid: p.id });
    ({ state, subs } = await env.st());
    expect(state.players.some((x) => x.id === p.id)).toBe(false);
    expect(hostView(state, subs).removed).toEqual([{ id: p.id, name: p.name }]);
    expect((await pollMe(env.svc, { g: env.gid, p: p.id, s: 0 }, "-1")).body.message).toBe("You've been signed out of this game");
    expect(await env.svc.join(p.code)).toEqual({ left: true });
    await env.host({ type: "player.restore", pid: p.id });
    ({ state, subs } = await env.st());
    expect(state.players.find((x) => x.id === p.id)).toMatchObject({ code: p.code, status: "alive" });
    expect(hostView(state, subs).removed).toEqual([]);
    expect(await env.svc.join(p.code)).toMatchObject({ pid: p.id, sess: 1 });
    // After the deal, signing out is for good.
    await env.host({ type: "deal" });
    await env.host({ type: "player.signOut", pid: p.id });
    ({ state, subs } = await env.st());
    expect(hostView(state, subs).removed).toEqual([]);
    await expect(env.host({ type: "player.restore", pid: p.id })).rejects.toThrow(/before the roles/);
  });

  it("never counts a signed-out guest toward a win", async () => {
    const env = await started(3, { traitors: 1, banishments: 1 }, ["A", "B", "C", "D", "E", "F"]);
    const { state } = await env.st();
    const t = aliveTraitors(state)[0];
    const out = await env.host({ type: "player.signOut", pid: t.id });
    const after = (await env.st()).state;
    expect(after.phase).toBe("over");
    expect(after.winner).toBe("faithful");
    expect(out.narration).toMatch(/Faithful have won/);
  });

  it("renames a guest, keeping id and code, and refuses a duplicate", async () => {
    const env = await started();
    const [p, q] = (await env.st()).state.players;
    await env.host({ type: "roster.rename", pid: p.id, name: "  Auntie   Jo " });
    const after = (await env.st()).state.players[0];
    expect(after).toMatchObject({ id: p.id, code: p.code, name: "Auntie Jo" });
    await expect(env.host({ type: "roster.rename", pid: p.id, name: q.name.toUpperCase() })).rejects.toThrow(/already/);
    await expect(env.host({ type: "roster.rename", pid: p.id, name: "   " })).rejects.toThrow();
  });

  it("keeps sign-out counters through a second game, and drops a guest who left", async () => {
    const env = await started();
    const [, , p, q] = (await env.st()).state.players;
    await env.host({ type: "player.regenerateCode", pid: p.id });
    await env.host({ type: "player.signOut", pid: q.id });
    await env.host({ type: "game.rematch" });
    const { state } = await env.st();
    expect(state.players.find((x) => x.id === p.id)!.sess).toBe(1);
    expect(state.players.some((x) => x.id === q.id)).toBe(false);
  });
});

/* ---------------- C6 ---------------- */

describe("C6: creating a game twice", () => {
  it("returns the game just created for the same names within 15 seconds, and calls the slug taken otherwise", async () => {
    const svc = new Service(new MemoryStore());
    const rng = seeded(1);
    const a = await svc.createGame({ slug: "game1", names: NAMES }, rng, T0);
    const b = await svc.createGame({ slug: "game1", names: [...NAMES] }, rng, T0 + 5_000);
    expect(b.id).toBe(a.id);
    expect(b.hostKey).toBe(a.hostKey);
    await expect(svc.createGame({ slug: "game1", names: NAMES }, rng, T0 + 16_000)).rejects.toThrow(/taken/);
    await expect(svc.createGame({ slug: "game1", names: [...NAMES, "Late"] }, rng, T0 + 5_000)).rejects.toThrow(/taken/);
    const c = await svc.createGame({ slug: "Game Two!", names: NAMES }, rng, T0);
    expect(c.id).toBe("game-two");
    await expect(svc.createGame({ slug: "api", names: NAMES }, rng, T0)).rejects.toThrow(/taken/);
    await expect(svc.createGame({ slug: "ab", names: NAMES }, rng, T0)).rejects.toThrow(/3 to 24/);
  });

  it("start over keeps the slug and links, signs every phone out, and frees codes; close frees the slug", async () => {
    const svc = new Service(new MemoryStore());
    const rng = seeded(1);
    const a = await svc.createGame({ slug: "game1", names: NAMES }, rng, T0);
    const p = a.players[0];
    const first = await pollMe(svc, { g: a.id, p: p.id, s: 0 }, "-1");
    const b = await svc.resetGame("game1", NAMES, rng, T0 + 60_000);
    expect(b.hostKey).toBe(a.hostKey);
    expect(b.players.map((x) => x.code)).not.toEqual(a.players.map((x) => x.code));
    expect((await pollMe(svc, { g: a.id, p: p.id, s: 0 }, String(first.body.v))).status).toBe(401);
    expect(await svc.join(p.code)).toBeNull();
    expect(await svc.join(b.players[0].code)).toMatchObject({ gid: "game1" });
    expect(await svc.deleteGame("game1")).toBe(true);
    expect(await svc.join(b.players[0].code)).toBeNull();
    expect(await svc.gameForHostKey(a.hostKey)).toBeNull();
    expect((await pollScreen(svc, "game1", "host", "-1")).body.none).toBe(true);
    const c = await svc.createGame({ slug: "game1", names: NAMES }, rng, T0 + 90_000);
    expect(c.hostKey).not.toBe(a.hostKey);
  });

  it("keeps guest codes unique across games", async () => {
    const svc = new Service(new MemoryStore());
    // The same seed deals the same codes; the second game must get fresh ones.
    const a = await svc.createGame({ slug: "one", names: NAMES }, seeded(5), T0);
    const b = await svc.createGame({ slug: "two", names: NAMES }, seeded(5), T0);
    const codesA = new Set(a.players.map((p) => p.code));
    for (const p of b.players) expect(codesA.has(p.code)).toBe(false);
    expect(await svc.join(a.players[0].code)).toMatchObject({ gid: "one" });
    expect(await svc.join(b.players[0].code)).toMatchObject({ gid: "two" });
  });
});

/* ---------------- C7 ---------------- */

describe("C7: a trivia answer that arrives after the question closed", () => {
  it("tells the player it was late instead of wrong", async () => {
    const env = await started();
    await env.host({ type: "trivia.start" }, T0);
    const { state } = await env.st();
    const [a, b] = alive(state);
    const q1 = state.trivia!.questions[0];
    await env.act(a.id, { type: "trivia.answer", qid: q1.id, choice: q1.correct }, T0 + 1000);
    // b's write passed validation before the host closed the question, and lands after.
    const loaded = await env.st();
    await env.host({ type: "trivia.next" }, T0 + 5000);
    await env.store.hsetNx(`g:${env.gid}:trivia:${loaded.state.trivia!.runId}:${q1.id}`, b.id, JSON.stringify({ choice: q1.correct, ms: 4000 }));
    const { state: s2, subs } = await env.st();
    const tb = playerView(s2, subs, b.id).task;
    const ta = playerView(s2, subs, a.id).task;
    expect(tb).toMatchObject({ kind: "trivia", status: "results", late: true });
    expect(ta).toMatchObject({ kind: "trivia", status: "results", late: false, correct: true });
  });
});

/* ---------------- C8 / C11 ---------------- */

class CountingStore extends MemoryStore {
  calls = 0;
}
for (const m of ["get", "set", "setNx", "del", "hset", "hsetNx", "hgetall", "incr", "decr", "expire", "rpush", "lrange", "mget"] as const) {
  const orig = MemoryStore.prototype[m] as (...a: unknown[]) => unknown;
  (CountingStore.prototype as unknown as Record<string, unknown>)[m] = function (this: CountingStore, ...a: unknown[]) {
    this.calls++;
    return orig.apply(this, a);
  };
}

describe("C8 and C11: polling", () => {
  it("includes the server clock in every state response", async () => {
    const env = await started();
    const f = aliveFaithful((await env.st()).state)[0];
    const me = await pollMe(env.svc, { g: env.gid, p: f.id, s: 0 }, "-1");
    expect(typeof me.body.now).toBe("number");
    expect(typeof (await pollMe(env.svc, { g: env.gid, p: f.id, s: 0 }, String(me.body.v))).body.now).toBe("number");
    const h = await pollScreen(env.svc, env.gid, "host", "-1");
    expect(typeof h.body.now).toBe("number");
    expect(typeof (await pollScreen(env.svc, env.gid, "tv", String(h.body.v))).body.now).toBe("number");
    expect(typeof (await pollScreen(new Service(new MemoryStore()), "nobody", "tv", "-1")).body.now).toBe("number");
  });

  it("costs one Redis command when a phone is up to date", async () => {
    const store = new CountingStore();
    const env = await started(7, {}, NAMES, store);
    const { state } = await env.st();
    for (const p of [aliveFaithful(state)[0], aliveTraitors(state)[0]]) {
      const s = { g: env.gid, p: p.id, s: 0 };
      const first = await pollMe(env.svc, s, "-1");
      store.calls = 0;
      const again = await pollMe(env.svc, s, String(first.body.v));
      expect(again.body.same).toBe(true);
      expect(store.calls).toBe(1);
    }
  });
});

/* ---------------- C9 / C10 ---------------- */

describe("C9 and C10: content", () => {
  it("ships 24 distinct food-themed charades titles", () => {
    expect(CHARADES_TITLES).toHaveLength(24);
    expect(new Set(CHARADES_TITLES).size).toBe(24);
  });

  it("exposes a sticker victim's real role to the TV", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    const fs = aliveFaithful((await env.st()).state);
    // One vote sends out the only player anyone voted for; then the table ends.
    await voteOut(env, fs[0].id);
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    let { state, subs } = await env.st();
    for (const p of alive(state)) {
      const t = playerView(state, subs, p.id).task;
      if (t.kind !== "night") throw new Error("expected night");
      await env.act(p.id, t.traitor
        ? { type: "night", mode: "murder", picks: t.targets.slice(0, t.need).map((x) => x.id) }
        : { type: "night", mode: "suspect", picks: [t.targets[0].id] });
    }
    await env.host({ type: "night.seal" });
    await serveBreakfast(env);
    await env.host({ type: "breakfast.continue" });
    await env.host({ type: "goto.roundtable" });
    ({ state } = await env.st());
    const tr = aliveTraitors(state)[0];
    await env.host({ type: "sticker.murder", pid: tr.id });
    ({ state, subs } = await env.st());
    expect(tvView(state, subs).players.find((p) => p.id === tr.id)!.role).toBe("traitor");
  });
});

/* ---------------- review fixes, 2026-11-21 ---------------- */

describe("review fixes after the rules overhaul", () => {
  it("migrate brings a pre-rounds save forward to the new Fire threshold", async () => {
    const { migrate, newGame, cryptoRng } = await import("@/lib/engine");
    const g = newGame("old", NAMES, cryptoRng) as unknown as Record<string, unknown>;
    const settings = { ...(g.settings as Record<string, unknown>) };
    delete settings.rounds;
    settings.endgameAt = 11;
    g.settings = settings;
    g.pot = 40;
    const m = migrate(g as unknown as Parameters<typeof migrate>[0]);
    expect(m.settings.rounds).toBe(3);
    expect(m.settings.endgameAt).toBe(6);
    expect((m as unknown as Record<string, unknown>).pot).toBeUndefined();
    // A save that already knows about rounds keeps whatever the host chose.
    const kept = migrate({ ...m, settings: { ...m.settings, endgameAt: 9 } });
    expect(kept.settings.endgameAt).toBe(9);
  });

  it("undo never brings a signed-out guest back into the banishment queue", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const { state: s0 } = await env.st();
    const live = alive(s0);
    const [a, b] = live;
    // Everyone else splits evenly between a and b, so both go out, a first.
    const rest = live.filter((p) => p !== a && p !== b);
    for (let i = 0; i < rest.length; i++) await env.act(rest[i].id, { type: "vote", target: i % 2 === 0 ? a.id : b.id });
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    let { state } = await env.st();
    const first = state.rt.banishedId!;
    const queued = first === a.id ? b.id : a.id;
    expect(state.rt.banishedIds).toEqual([queued]);
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "player.signOut", pid: queued });
    await env.host({ type: "undo" });
    ({ state } = await env.st());
    expect(state.players.find((p) => p.id === queued)!.status).toBe("left");
    expect(state.rt.banishedIds).not.toContain(queued);
    expect(state.rt.tie).not.toContain(queued);
    expect(state.teams.every((t) => !t.members.includes(queued))).toBe(true);
  });

  it("signing out a tied player in a revote settles the seat instead of freezing the table", async () => {
    const env = await started();
    await env.host({ type: "goto.roundtable" });
    await env.host({ type: "rt.openVoting" });
    const { state: s0 } = await env.st();
    const [a, b, c, d, ...voters] = alive(s0);
    // A is clear at 7; B and C tie at 6 for the last seat; D gets nothing.
    for (let i = 0; i < voters.length; i++) {
      const target = i < 7 ? a.id : i < 13 ? b.id : c.id;
      await env.act(voters[i].id, { type: "vote", target });
    }
    void d;
    await env.host({ type: "rt.closeVoting" });
    await env.host({ type: "rt.revealAll" });
    await env.host({ type: "rt.banish" });
    let { state } = await env.st();
    expect(state.rt.banishedId).toBe(a.id);
    expect(state.rt.pending.sort()).toEqual([b.id, c.id].sort());
    await env.host({ type: "rt.revealRole" });
    await env.host({ type: "rt.continue" });
    ({ state } = await env.st());
    expect(state.rt.stage).toBe("voting");
    expect(state.rt.tie.sort()).toEqual([b.id, c.id].sort());
    await env.host({ type: "player.signOut", pid: b.id });
    ({ state } = await env.st());
    // Only C is left for the one remaining seat, so C is banished outright.
    expect(state.rt.stage).toBe("banished");
    expect(state.rt.banishedId).toBe(c.id);
    expect(state.rt.tie).toEqual([]);
    expect(state.players.find((p) => p.id === b.id)!.status).toBe("left");
  });

  it("keeps a signed-out guest off the game-over ghost and suspect lists", async () => {
    const env = await started();
    const { state, subs } = await env.st();
    const [gone, stays] = aliveFaithful(state);
    const t = aliveTraitors(state)[0];
    const g = structuredClone(state);
    g.players.find((p) => p.id === gone.id)!.status = "left";
    g.phase = "over";
    g.winner = "traitors";
    g.suspectTotals = { [gone.id]: 5, [stays.id]: 2 };
    const sub = structuredClone(subs);
    sub.ghost = { [gone.id]: [t.id], [stays.id]: [t.id] };
    const final = hostView(g, sub).final!;
    expect(final.ghosts.map((x) => x.id)).toEqual([stays.id]);
    expect(final.suspects.map((x) => x.id)).toEqual([stays.id]);
  });
});
