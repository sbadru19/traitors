import { describe, expect, it } from "vitest";
import { suggestRules } from "@/lib/content";
import { joinWithCode, registerGuest } from "@/lib/join";
import { pollMe } from "@/lib/poll";
import { hostActionSchema, registerSchema, settingsSchema } from "@/lib/schemas";
import { Service } from "@/lib/service";
import { verify } from "@/lib/session";
import { MemoryStore } from "@/lib/store";
import type { HostAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const T0 = 1_000_000;

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

/** A game whose guests sign themselves in: no names at creation. */
async function open(settings: Record<string, unknown> = {}, store = new MemoryStore()) {
  const svc = new Service(store);
  const rng = seeded(7);
  await svc.createGame({ hostName: "Sam", slug: "party", names: [], settings: { selfJoin: true, ...settings } }, rng, T0);
  const gid = "party";
  const st = async () => (await svc.load(gid))!;
  const host = (a: HostAction, now = T0) => svc.hostAction(gid, a, rng, now);
  const reg = (name: string) => svc.register(gid, name, rng);
  return { svc, gid, st, host, reg, rng, store };
}

describe("a game guests sign themselves into", () => {
  it("is created with nobody on the list", async () => {
    const { st } = await open();
    const { state } = await st();
    expect(state.phase).toBe("lobby");
    expect(state.players).toEqual([]);
    expect(state.settings.selfJoin).toBe(true);
  });

  it("still needs names when the host enters them", async () => {
    const svc = new Service(new MemoryStore());
    await expect(svc.createGame({ hostName: "Sam", slug: "party", names: [] }, seeded(), T0)).rejects.toThrow(/at least 3/);
  });

  it("seats a guest by name, already joined, with a code of their own", async () => {
    const { reg, st, svc, gid } = await open();
    const r = await reg("  Maya   Patel ");
    const { state, subs } = await st();
    expect(state.players.map((p) => p.name)).toEqual(["Maya Patel"]);
    expect(state.players[0].id).toBe(r.pid);
    expect(state.players[0].code).toHaveLength(5);
    expect(subs.joined[r.pid]).toBe(true);
    // The session works on the phone straight away.
    const me = await pollMe(svc, { g: gid, p: r.pid, s: r.sess }, "", T0);
    expect(me.status).toBe(200);
    expect((me.body.view as ReturnType<typeof playerView>).me.name).toBe("Maya Patel");
  });

  it("shows the guest their own code in the lobby, so a closed tab can get back in", async () => {
    const { reg, st } = await open();
    const r = await reg("Maya");
    const { state, subs } = await st();
    expect(playerView(state, subs, r.pid).me.code).toBe(state.players[0].code);
  });

  it("puts the name on the TV with no code beside it", async () => {
    const { reg, st } = await open();
    await reg("Maya");
    const { state, subs } = await st();
    const tv = tvView(state, subs);
    expect(tv.roll).toEqual([{ id: state.players[0].id, name: "Maya", code: null, joined: true }]);
    expect(JSON.stringify(tv)).not.toContain(state.players[0].code);
    expect(JSON.stringify(tv)).not.toContain(state.hostPin);
  });

  it("refuses a name someone already took, whatever the capitals", async () => {
    const { reg, st } = await open();
    await reg("Maya");
    await expect(reg("maya")).rejects.toThrow(/already/i);
    expect((await st()).state.players).toHaveLength(1);
  });

  it("refuses an empty name", async () => {
    const { reg } = await open();
    await expect(reg("   ")).rejects.toThrow(/name/i);
  });

  it("refuses a name with nothing to read in it", async () => {
    const { reg } = await open();
    await expect(reg("\u200B\u200B")).rejects.toThrow(/name/i);
    await expect(reg("...")).rejects.toThrow(/name/i);
  });

  it("sees through invisible characters and wide letters when checking for a taken name", async () => {
    const { reg, st } = await open();
    await reg("Maya");
    await expect(reg("Ma\u200Bya")).rejects.toThrow(/already/i);
    await expect(reg("\uFF2D\uFF41\uFF59\uFF41")).rejects.toThrow(/already/i);
    await reg("Zo\u00EB");
    expect((await st()).state.players.map((p) => p.name)).toEqual(["Maya", "Zo\u00EB"]);
  });

  it("refuses the forty-first guest", async () => {
    const { reg } = await open();
    for (let i = 0; i < 40; i++) await reg(`Guest ${i + 1}`);
    await expect(reg("One Too Many")).rejects.toThrow(/full|40/i);
  });

  it("refuses sign-ups on a game whose host enters the names", async () => {
    const svc = new Service(new MemoryStore());
    await svc.createGame({ hostName: "Sam", slug: "party", names: ["A", "B", "C", "D", "E"] }, seeded(), T0);
    await expect(svc.register("party", "Maya", seeded())).rejects.toThrow(/host/i);
  });

  it("refuses sign-ups for a game that doesn't exist", async () => {
    const svc = new Service(new MemoryStore());
    await expect(svc.register("nowhere", "Maya", seeded())).rejects.toThrow(/no game/i);
  });

  it("stops taking names when the host closes sign-ups, and takes them again when reopened", async () => {
    const { reg, host } = await open();
    await reg("Maya");
    await host({ type: "settings.set", settings: { selfJoin: false } });
    await expect(reg("Ben")).rejects.toThrow(/closed/i);
    await host({ type: "settings.set", settings: { selfJoin: true } });
    await expect(reg("Ben")).resolves.toBeTruthy();
  });

  it("stops taking names once the roles are dealt", async () => {
    const { reg, host } = await open({ traitors: 1 });
    for (const n of ["A", "B", "C", "D", "E"]) await reg(n);
    await host({ type: "deal" });
    await expect(reg("Late")).rejects.toThrow(/started|closed/i);
  });

  it("deals to whoever signed up", async () => {
    const { reg, host, st } = await open({ traitors: 2 });
    for (let i = 0; i < 9; i++) await reg(`Guest ${i + 1}`);
    await host({ type: "deal" });
    const { state } = await st();
    expect(state.phase).toBe("reveal");
    expect(state.players.filter((p) => p.role === "traitor")).toHaveLength(2);
  });

  it("seats twenty guests who all tap at once", async () => {
    const { reg, st } = await open();
    const names = Array.from({ length: 20 }, (_, i) => `Guest ${i + 1}`);
    await Promise.all(names.map((n) => reg(n)));
    const { state, subs } = await st();
    expect(state.players.map((p) => p.name).sort()).toEqual([...names].sort());
    expect(new Set(state.players.map((p) => p.code)).size).toBe(20);
    expect(Object.keys(subs.joined)).toHaveLength(20);
  });

  it("lets a guest back in with their code on another phone", async () => {
    const { reg, st, svc } = await open();
    const r = await reg("Maya");
    const code = (await st()).state.players[0].code;
    const j = await joinWithCode(code, "1.2.3.4", svc);
    expect(j.ok).toBe(true);
    if (j.ok) expect(verify<{ p: string }>(j.token)?.p).toBe(r.pid);
  });

  it("keeps a guest who signed up after the snapshot when the host undoes a setting", async () => {
    const { reg, host, st } = await open();
    await reg("Maya");
    await host({ type: "settings.set", settings: { rounds: 4 } });
    const late = await reg("Ben");
    await host({ type: "undo" });
    const { state, subs } = await st();
    expect(state.settings.rounds).toBe(3);
    expect(state.players.map((p) => p.name)).toEqual(["Maya", "Ben"]);
    expect(subs.joined[late.pid]).toBe(true);
  });

  it("keeps a removed guest out when the host undoes", async () => {
    const { reg, host, st } = await open();
    const maya = await reg("Maya");
    await host({ type: "settings.set", settings: { rounds: 4 } });
    await host({ type: "player.signOut", pid: maya.pid });
    await host({ type: "undo" });
    expect((await st()).state.players).toEqual([]);
  });

  it("lets the host add a guest by name, who then signs in with a code", async () => {
    const { reg, host, st } = await open();
    await reg("Maya");
    await host({ type: "roster.add", name: "Grandma" });
    const { state, subs } = await st();
    expect(state.players.map((p) => p.name)).toEqual(["Maya", "Grandma"]);
    const g = state.players[1];
    expect(subs.joined[g.id]).toBeUndefined();
    // Not in yet, so the TV shows the code to type.
    expect(tvView(state, subs).roll?.[1]).toEqual({ id: g.id, name: "Grandma", code: g.code, joined: false });
    await expect(host({ type: "roster.add", name: "maya" })).rejects.toThrow(/already/i);
  });

  it("lets a name the host removed sign up again, as a new guest; the old phone stays out", async () => {
    const { reg, host, st, svc, gid } = await open();
    const r = await reg("Maya");
    await host({ type: "player.signOut", pid: r.pid });
    const again = await reg("Maya");
    const { state } = await st();
    expect(state.players.map((p) => p.id)).toEqual([again.pid]);
    expect((await pollMe(svc, { g: gid, p: r.pid, s: r.sess }, "", T0)).status).toBe(401);
  });

  it("never brings a signed-out guest back, or seats a name twice, when the host undoes", async () => {
    const { reg, host, st, svc, gid } = await open();
    const bob = await reg("Bob");
    await host({ type: "settings.set", settings: { rounds: 4 } });
    await host({ type: "player.signOut", pid: bob.pid });
    const bob2 = await reg("Bob");
    await host({ type: "undo" });
    const { state } = await st();
    expect(state.settings.rounds).toBe(3);
    expect(state.players.map((p) => p.id)).toEqual([bob2.pid]);
    expect((await pollMe(svc, { g: gid, p: bob.pid, s: bob.sess }, "", T0)).status).toBe(401);
  });

  it("keeps a rename, and the guest who took the old name, when the host undoes", async () => {
    const { reg, host, st } = await open();
    const ann = await reg("Ann");
    await host({ type: "settings.set", settings: { rounds: 4 } });
    await host({ type: "roster.rename", pid: ann.pid, name: "Ann B" });
    await reg("Ann");
    await host({ type: "undo" });
    const { state } = await st();
    expect(state.settings.rounds).toBe(3);
    expect(state.players.map((p) => p.name)).toEqual(["Ann B", "Ann"]);
  });

  it("refuses a whole-list save from an old screen, which could drop a guest who just signed up", async () => {
    const { reg, host, st } = await open();
    await reg("Maya");
    await expect(host({ type: "roster.set", names: ["A", "B", "C"] })).rejects.toThrow(/sign themselves in/i);
    await host({ type: "settings.set", settings: { selfJoin: false } });
    await expect(host({ type: "roster.set", names: ["A", "B", "C"] })).rejects.toThrow(/sign themselves in/i);
    expect((await st()).state.players.map((p) => p.name)).toEqual(["Maya"]);
  });

  it("keeps a name typed at the door short enough for its tile on the TV", async () => {
    const { reg, st } = await open();
    await reg("Maximilian-Alexander the Third");
    const [p] = (await st()).state.players;
    expect(p.name).toBe("Maximilian-Alexa");
    // The host's own additions keep the full thirty characters.
    await expect(reg("maximilian-alexa")).rejects.toThrow(/already/i);
  });

  it("tells a guest whose name is taken how to get back to their own seat", async () => {
    const { reg } = await open();
    await reg("Bob");
    await expect(reg("Bob")).rejects.toThrow(/add a last initial.*see the host/i);
  });

  it("releases only its own lock", async () => {
    const { svc, gid, reg, store } = await open();
    await reg("Maya");
    // Another writer holds the lock; a finished request must not delete it.
    await store.set("lock:party", "someone-else");
    await expect(svc.hostAction(gid, { type: "settings.set", settings: { rounds: 4 } }, seeded(), T0)).rejects.toThrow(/in progress/i);
    expect(await store.get("lock:party")).toBe("someone-else");
  });

  it("starts over with nobody on the list", async () => {
    const { reg, svc, gid, st } = await open();
    const r = await reg("Maya");
    await svc.resetGame(gid, [], seeded(9), T0);
    const { state } = await st();
    expect(state.players).toEqual([]);
    expect(state.settings.selfJoin).toBe(true);
    // The old phone is signed out.
    expect((await pollMe(svc, { g: gid, p: r.pid, s: r.sess }, "", T0)).status).toBe(401);
  });

  it("keeps sign-ups open in a second game, with the same guests", async () => {
    const { reg, host, st } = await open({ traitors: 1 });
    for (const n of ["A", "B", "C", "D", "E"]) await reg(n);
    await host({ type: "deal" });
    await host({ type: "game.rematch" });
    await reg("Latecomer");
    expect((await st()).state.players.map((p) => p.name)).toEqual(["A", "B", "C", "D", "E", "Latecomer"]);
  });

  it("tells the host and the TV whether the door is open, closed, or was never there", async () => {
    const { st, reg, host } = await open({ traitors: 1 });
    const views = async () => {
      const { state, subs } = await st();
      return [hostView(state, subs).signups, tvView(state, subs).signups];
    };
    expect(await views()).toEqual(["open", "open"]);
    for (const n of ["A", "B", "C", "D", "E"]) await reg(n);
    await host({ type: "settings.set", settings: { selfJoin: false } });
    expect(await views()).toEqual(["closed", "closed"]);
    await host({ type: "deal" });
    expect(await views()).toEqual([null, null]);
    const svc = new Service(new MemoryStore());
    await svc.createGame({ hostName: "Sam", slug: "listed", names: ["A", "B", "C", "D", "E"] }, seeded(), T0);
    const listed = (await svc.load("listed"))!;
    expect(hostView(listed.state, listed.subs).signups).toBeNull();
  });

  it("gives the host a welcome that says everyone is in, not how to get a code", async () => {
    const { st } = await open();
    const { state, subs } = await st();
    const lines = hostView(state, subs).script!.lines.join(" ");
    expect(lines).toContain("You scanned the code and typed your name");
    expect(lines).not.toContain("Each of you has a code from me");
    const svc = new Service(new MemoryStore());
    await svc.createGame({ hostName: "Sam", slug: "listed", names: ["A", "B", "C", "D", "E"] }, seeded(), T0);
    const listed = (await svc.load("listed"))!;
    expect(hostView(listed.state, listed.subs).script!.lines.join(" ")).toContain("Each of you has a code from me");
  });
});

describe("registerGuest, the door's one request", () => {
  it("mints a player session for the new guest", async () => {
    const { svc, gid, st } = await open();
    const r = await registerGuest(gid, "Maya", "1.2.3.4", null, svc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = verify<{ g: string; p: string; s: number }>(r.token);
    expect(s?.g).toBe(gid);
    expect(s?.p).toBe((await st()).state.players[0].id);
  });

  it("gives a phone that is already in the same seat instead of a second one", async () => {
    const { svc, gid, st } = await open();
    const first = await registerGuest(gid, "Maya", "1.2.3.4", null, svc);
    if (!first.ok) throw new Error("first sign-up failed");
    const mine = verify<{ g: string; p: string; s: number }>(first.token)!;
    const again = await registerGuest(gid, "Maya again", "1.2.3.4", mine, svc);
    expect(again.ok).toBe(true);
    expect((await st()).state.players.map((p) => p.name)).toEqual(["Maya"]);
  });

  it("ignores a session from another game", async () => {
    const { svc, gid, st } = await open();
    const r = await registerGuest(gid, "Maya", "1.2.3.4", { g: "elsewhere", p: "x", s: 0 }, svc);
    expect(r.ok).toBe(true);
    expect((await st()).state.players).toHaveLength(1);
  });

  it("says why a taken name was refused", async () => {
    const { svc, gid } = await open();
    await registerGuest(gid, "Maya", "1.2.3.4", null, svc);
    const r = await registerGuest(gid, "MAYA", "5.6.7.8", null, svc);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/already/i);
  });

  it("slows one address that keeps signing up", async () => {
    const { svc, gid } = await open();
    let last = await registerGuest(gid, "Guest 0", "9.9.9.9", null, svc);
    for (let i = 1; i <= 80 && last.ok; i++) last = await registerGuest(gid, `Guest ${i}`, "9.9.9.9", null, svc);
    expect(last.ok).toBe(false);
  });

  it("answers a missing game with a 404", async () => {
    const svc = new Service(new MemoryStore());
    const r = await registerGuest("nowhere", "Maya", "1.2.3.4", null, svc);
    expect(r).toMatchObject({ ok: false, status: 404 });
  });
});

describe("schemas", () => {
  it("accept the sign-up setting, the host's add, and the door's request", () => {
    expect(settingsSchema.parse({ selfJoin: true }).selfJoin).toBe(true);
    expect(hostActionSchema.parse({ type: "roster.add", name: "Grandma" })).toEqual({ type: "roster.add", name: "Grandma" });
    expect(registerSchema.parse({ game: "party", name: "Maya" })).toEqual({ game: "party", name: "Maya" });
    expect(() => registerSchema.parse({ game: "party", name: "x".repeat(61) })).toThrow();
  });
});

describe("suggestRules", () => {
  it("scales the Traitors and the pace to the room", () => {
    expect(suggestRules(6)).toEqual({ traitors: 1, murders: 1, banishments: 1, endgameAt: 3 });
    expect(suggestRules(10)).toEqual({ traitors: 2, murders: 1, banishments: 1, endgameAt: 4 });
    expect(suggestRules(16)).toEqual({ traitors: 3, murders: 2, banishments: 2, endgameAt: 5 });
    expect(suggestRules(24)).toEqual({ traitors: 5, murders: 2, banishments: 2, endgameAt: 6 });
  });

  it("always leaves fewer Traitors than half the room", () => {
    for (let n = 5; n <= 40; n++) expect(suggestRules(n).traitors).toBeLessThan(n / 2);
  });
});
