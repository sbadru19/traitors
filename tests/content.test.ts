import { describe, expect, it } from "vitest";
import { CHARADES_TITLES } from "@/lib/charades";
import { ALL_MISSIONS, DEFAULT_SETTINGS, SIDE_MISSION_DEFS, TUNE_PLAYLIST_URL, playlistFor, songCue } from "@/lib/content";
import { applyHost, GameError, liveSide, migrate, newGame } from "@/lib/engine";
import { HEADSUP_RULES, HEADSUP_WORDS, headsUpRules } from "@/lib/headsup";
import { missionsFor, sideMissionFor, sideMissionsFor } from "@/lib/packs";
import { hostActionSchema } from "@/lib/schemas";
import { MISSION_LINES, OPENERS, WELCOME, withCounts } from "@/lib/script";
import { drawTrivia } from "@/lib/trivia";
import { TRIVIA_BANK, TRIVIA_CATEGORIES } from "@/lib/trivia-bank";
import { emptySubs, teamNamesFor, CHARADES_TEAM_NAMES, type GameState, type HostAction, type Settings } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const NAMES = Array.from({ length: 20 }, (_, i) => `Guest ${i + 1}`);
const T0 = 1_000_000;
const subs = emptySubs();

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

/** The first night's content, and a second night's: what the old game packs 1 and 2 offered. */
const NIGHT1: Partial<Settings> = { missions: ["trivia", "flipcup", "charades"], sideMissions: ["sticker", "toast"] };
const NIGHT2: Partial<Settings> = { missions: ["trivia", "headsup", "tune"], sideMissions: ["highfive", "errand"] };

/** A running game in round 1's Mission step, on the given content. */
function playing(settings: Partial<Settings>, seed = 7) {
  const rng = seeded(seed);
  let g = newGame("game1", NAMES, rng, { traitors: 5, ...settings });
  const act = (a: HostAction, now = T0) => (g = applyHost(g, subs, a, rng, now).state);
  act({ type: "deal" });
  act({ type: "start" });
  act({ type: "begin" });
  return { get g() { return g; }, set g(x: GameState) { g = x; }, act, rng };
}
type Env = ReturnType<typeof playing>;

/** Heads Up picked, three teams dealt, the rules on screen. */
function headsUp(seconds?: number) {
  const env = playing(NIGHT2);
  env.act({ type: "mission.pick", id: "headsup" });
  env.act({ type: "teams.deal", count: 3 });
  env.act(seconds === undefined ? { type: "charades.start" } : { type: "charades.start", seconds });
  return env;
}
const cs = (env: Env) => env.g.charades!;
const active = (env: Env) => cs(env).order[cs(env).turnIndex];

describe("content settings", () => {
  it("default to the first night's content under the title Traitors", () => {
    expect(DEFAULT_SETTINGS.missions).toEqual(["trivia", "flipcup", "charades"]);
    expect(DEFAULT_SETTINGS.sideMissions).toEqual(["sticker", "toast"]);
    expect(DEFAULT_SETTINGS.title).toBe("Traitors");
    const g = newGame("g", NAMES, seeded());
    expect(g.settings.missions).toEqual(DEFAULT_SETTINGS.missions);
    expect(g.hostKey).toHaveLength(22);
    expect(g.tvKey).toHaveLength(22);
    expect(g.hostKey).not.toBe(g.tvKey);
  });

  it("take any mix of missions in the host's order, and refuse an empty or unknown list", () => {
    const rng = seeded();
    let g = newGame("g", NAMES, rng);
    const set = (settings: Partial<Settings>) => (g = applyHost(g, subs, { type: "settings.set", settings }, rng).state);
    set({ missions: ["tune", "trivia", "minute", "tune"] });
    expect(g.settings.missions).toEqual(["tune", "trivia"]);
    expect(missionsFor(g.settings).map((m) => m.id)).toEqual(["tune", "trivia"]);
    expect(() => set({ missions: ["minute"] })).toThrow(GameError);
    expect(() => set({ missions: [] })).toThrow(GameError);
    expect(hostActionSchema.safeParse({ type: "settings.set", settings: { missions: ["trivia"] } }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "settings.set", settings: { pack: 2 } }).success).toBe(true); // unknown keys are dropped
    expect(hostActionSchema.safeParse({ type: "game.rematch", pack: 2 }).success).toBe(true);
  });

  it("place side missions by round, never the same one twice, and name the watcher", () => {
    const rng = seeded();
    let g = newGame("g", NAMES, rng);
    const set = (settings: Partial<Settings>) => (g = applyHost(g, subs, { type: "settings.set", settings }, rng).state);
    set({ sideMissions: ["toast", "", "toast", "highfive", "nope", ""], watcher: "  Sam   Rivera " });
    expect(g.settings.sideMissions).toEqual(["toast", "", "", "highfive"]);
    expect(g.settings.watcher).toBe("Sam Rivera");
    expect(sideMissionFor(g.settings, 2)?.name).toBe("The toast");
    expect(sideMissionFor(g.settings, 3)).toBeNull();
    expect(sideMissionFor(g.settings, 5)?.name).toBe("The high five");
    expect(sideMissionFor(g.settings, 1)).toBeNull();
    const toast = sideMissionFor(g.settings, 2)!;
    expect(toast.traitorText).toContain("Make sure Sam Rivera hears it. Sam Rivera tells the host when it's done.");
    expect(toast.hostText).toContain("Sam Rivera knows who was toasted.");
    expect(toast.tableLine).toContain("Sam Rivera was watching");
    // Nobody named: the host is the watcher, and the lines say so without a stray name.
    set({ watcher: "" });
    const alone = sideMissionFor(g.settings, 2)!;
    expect(alone.traitorText).toContain("Make sure the host hears it.");
    expect(alone.traitorText).not.toContain("tells the host");
    expect(alone.hostText).toContain("You saw who was toasted.");
    expect(alone.tableLine).toContain("I was watching");
    expect(sideMissionFor({ ...g.settings, sideMissions: ["highfive"] }, 2)!.traitorText).toContain("The host has to see it land.");
    // The secret ones never name their method at the table; the sticker is announced, since the host checks glasses.
    const method: Record<string, RegExp> = { toast: /toast|clink/i, highfive: /high.?five|slap/i, errand: /errand|leave the room|left the room/i };
    for (const d of SIDE_MISSION_DEFS) {
      const m = d.build(2, "Sam");
      expect(m.id).toBe(d.id);
      if (method[d.id]) expect(m.tableLine).not.toMatch(method[d.id]);
    }
  });

  it("pick trivia categories from the bank and draw ten balanced questions", () => {
    const rng = seeded();
    let g = newGame("g", NAMES, rng);
    g = applyHost(g, subs, { type: "settings.set", settings: { triviaCategories: ["movies", "nope", "animals", "movies"] } }, rng).state;
    expect(g.settings.triviaCategories).toEqual(["movies", "animals"]);
    const drawn = drawTrivia(g.settings.triviaCategories, seeded(3));
    expect(drawn).toHaveLength(10);
    expect(new Set(drawn.map((q) => q.id)).size).toBe(10);
    const by = (c: string) => drawn.filter((q) => TRIVIA_BANK.find((b) => b.id === q.id)!.category === c).length;
    expect(by("movies") + by("animals")).toBe(10);
    expect(Math.abs(by("movies") - by("animals"))).toBe(0);
    // Three categories: four, three, three.
    const three = drawTrivia(["music", "sports", "food"], seeded(4)).map((q) => TRIVIA_BANK.find((b) => b.id === q.id)!.category);
    expect([...new Set(three)].map((c) => three.filter((x) => x === c).length).sort()).toEqual([3, 3, 4]);
    // No category: the whole bank.
    const any = drawTrivia([], seeded(5));
    expect(any).toHaveLength(10);
    expect(new Set(any.map((q) => TRIVIA_BANK.find((b) => b.id === q.id)!.category)).size).toBeGreaterThan(3);
    // The bank itself.
    expect(TRIVIA_CATEGORIES).toHaveLength(15);
    for (const c of TRIVIA_CATEGORIES) expect(TRIVIA_BANK.filter((q) => q.category === c.id)).toHaveLength(14);
    for (const q of TRIVIA_BANK) {
      expect(q.answers).toHaveLength(4);
      expect(new Set(q.answers).size).toBe(4);
      expect(q.correct).toBeGreaterThanOrEqual(0);
      expect(q.correct).toBeLessThan(4);
    }
    expect(new Set(TRIVIA_BANK.map((q) => q.id)).size).toBe(TRIVIA_BANK.length);
  });

  it("take a title and a Spotify playlist, and fall back to the house playlist", () => {
    const rng = seeded();
    let g = newGame("g", NAMES, rng);
    const set = (settings: Partial<Settings>) => (g = applyHost(g, subs, { type: "settings.set", settings }, rng).state);
    set({ title: "  Sameer's   Traitors " });
    expect(g.settings.title).toBe("Sameer's Traitors");
    set({ title: "" });
    expect(g.settings.title).toBe("Traitors");
    expect(playlistFor(g.settings)).toBe(TUNE_PLAYLIST_URL);
    expect(songCue(0, g.settings)).toBe("Song 1: Mr. Brightside, The Killers");
    set({ playlistUrl: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc" });
    expect(g.settings.playlistUrl).toBe("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M");
    expect(songCue(0, g.settings)).toBe("Song 1: your pick");
    expect(() => set({ playlistUrl: "https://example.com/x" })).toThrow(/Spotify/);
    set({ playlistUrl: "" });
    expect(playlistFor(g.settings)).toBe(TUNE_PLAYLIST_URL);
  });

  it("migrate a game saved with a numbered pack to named content", () => {
    const g = newGame("g", NAMES, seeded());
    const { missions: _m, sideMissions: _s, ...rest } = g.settings;
    const two = migrate({ ...g, settings: { ...rest, pack: 2 } as unknown as Settings });
    expect(two.settings.missions).toEqual(["trivia", "headsup", "tune"]);
    expect(two.settings.sideMissions).toEqual(["highfive", "errand"]);
    expect(two.settings).not.toHaveProperty("pack");
    const one = migrate({ ...g, settings: { ...rest } as unknown as Settings });
    expect(one.settings.missions).toEqual(["trivia", "flipcup", "charades"]);
  });

  it("a rematch keeps the content and the links, and starts over at three rounds", () => {
    const env = playing(NIGHT2);
    const g = { ...env.g, settings: { ...env.g.settings, rounds: 5, traitors: 4 } };
    const next = applyHost(g, subs, { type: "game.rematch" }, env.rng).state;
    expect(next.settings.rounds).toBe(3);
    expect(next.settings.traitors).toBe(4);
    expect(next.settings.missions).toEqual(NIGHT2.missions);
    expect(next.hostKey).toBe(env.g.hostKey);
    expect(next.tvKey).toBe(env.g.tvKey);
  });
});

describe("the script's counts", () => {
  it("read unchanged on the defaults and with the game's numbers otherwise", () => {
    const d = { banishments: 2, murders: 2, discussion: 10 };
    for (const l of [...WELCOME, ...OPENERS.roundTable, ...OPENERS.banishBefore]) expect(withCounts(l, d)).toBe(l);
    const one = { banishments: 1, murders: 1, discussion: 5 };
    const welcome = WELCOME.map((l) => withCounts(l, one)).join(" ");
    expect(welcome).toContain("The person with the most votes leaves the game, and shows the room");
    expect(welcome).toContain("where you talk and vote and one person goes. Then night, where the Traitors take one more.");
    expect(welcome).toContain("you talk for five minutes");
    expect(withCounts(OPENERS.roundTable[0], one)).toContain("You get five minutes to talk");
    expect(withCounts(OPENERS.roundTable[0], one)).toMatch(/Five minutes\. Go\.$/);
    expect(withCounts(OPENERS.banishBefore[2], one)).toMatch(/^One name tonight\. If you voted/);
    const three = { banishments: 3, murders: 3, discussion: 15 };
    expect(WELCOME.map((l) => withCounts(l, three)).join(" ")).toContain("The three people with the most votes leave the game");
    expect(withCounts(OPENERS.banishBefore[2], three)).toMatch(/^Three names tonight/);
    // Every game reads its own numbers on the host screen.
    const g = newGame("g", NAMES, seeded(), { banishments: 1, discussion: 5 });
    expect(hostView(g, subs).script!.lines.join(" ")).toContain("where you talk and vote and one person goes");
  });
});

describe("content lookups", () => {
  it("every mission has what the wizard shows", () => {
    expect(ALL_MISSIONS.map((m) => m.id)).toEqual(["trivia", "flipcup", "charades", "headsup", "tune"]);
    for (const m of ALL_MISSIONS) {
      expect(m.needs.length).toBeGreaterThan(10);
      expect(m.reward).not.toMatch(/\$|pot/i);
    }
    const hu = ALL_MISSIONS.find((m) => m.id === "headsup")!;
    expect(hu.reward).toBe(ALL_MISSIONS.find((m) => m.id === "charades")!.reward);
  });

  it("the second night's side missions never name the method at the table", () => {
    const s = { ...DEFAULT_SETTINGS, ...NIGHT2 };
    expect(sideMissionsFor(s).map((m) => m.name)).toEqual(["The high five", "The errand"]);
    expect(sideMissionFor(s, 1)).toBeNull();
    expect(sideMissionFor(s, 2)!.tableLine).not.toMatch(/high.?five|hand|slap/i);
    expect(sideMissionFor(s, 3)!.tableLine).not.toMatch(/errand|leave the room|left the room/i);
    expect(sideMissionFor(s, 2)!.forOthers("Ali")).toContain("Ali is trying to get a high five");
  });

  it("Heads Up has sixty words, its own rules, and its own lines", () => {
    expect(HEADSUP_WORDS).toHaveLength(60);
    expect(new Set(HEADSUP_WORDS).size).toBe(60);
    expect(HEADSUP_RULES).toHaveLength(7);
    expect(headsUpRules(60).at(-1)).toBe("60 seconds per team. Most words wins. A tie gets a 30-second tiebreak.");
    expect(headsUpRules().at(-1)).toBe(HEADSUP_RULES.at(-1));
    expect(MISSION_LINES.headsup).toHaveLength(4);
    expect(teamNamesFor("headsup")).toBe(CHARADES_TEAM_NAMES);
  });
});

describe("a game on the second night's content", () => {
  it("offers only its own missions", () => {
    const env = playing(NIGHT2);
    expect(() => env.act({ type: "mission.pick", id: "charades" })).toThrow(GameError);
    expect(() => env.act({ type: "mission.pick", id: "flipcup" })).toThrow(GameError);
    env.act({ type: "mission.pick", id: "headsup" });
    expect(env.g.missionId).toBe("headsup");
  });

  it("the first night never offers Heads Up", () => {
    const env = playing(NIGHT1);
    expect(() => env.act({ type: "mission.pick", id: "headsup" })).toThrow(GameError);
  });

  it("runs the Trivia Sprint on questions drawn into the game", () => {
    const env = playing({ ...NIGHT2, triviaCategories: ["bollywood"] });
    env.act({ type: "trivia.start" });
    const qs = env.g.trivia!.questions;
    expect(qs).toHaveLength(10);
    expect(qs.every((q) => q.id.startsWith("bollywood-"))).toBe(true);
    const h = hostView(env.g, subs);
    expect(h.trivia!.question.id).toBe(qs[0].id);
    expect(h.trivia!.total).toBe(10);
    const p = env.g.players[0];
    expect(playerView(env.g, subs, p.id).task).toMatchObject({ kind: "trivia", question: { id: qs[0].id, q: qs[0].q } });
    env.act({ type: "trivia.next" });
    env.act({ type: "trivia.advance" }, T0 + 20_000);
    expect(hostView(env.g, subs).trivia!.question.id).toBe(qs[1].id);
    // A second sprint in a later game draws afresh.
    const again = playing({ ...NIGHT2, triviaCategories: ["bollywood"] }, 9);
    again.act({ type: "trivia.start" });
    expect(again.g.trivia!.questions.map((q) => q.id)).not.toEqual(qs.map((q) => q.id));
  });

  it("hands out the high five at round 2 and the errand at round 3, and the first night keeps the sticker and the toast", () => {
    for (const [settings, names] of [[NIGHT2, ["The high five", "The errand"]], [NIGHT1, ["The sticker", "The toast"]]] as const) {
      const env = playing(settings);
      for (const [i, round] of [2, 3].entries()) {
        env.g = { ...env.g, round, step: "breakfast", side: null };
        // Hand the side mission out the way breakfast does: through migrate on a game with no side yet.
        const g = migrate({ ...structuredClone(env.g), side: undefined as never });
        const live = liveSide(g);
        expect(live?.mission.name).toBe(names[i]);
        const traitor = g.players.find((p) => p.id === live!.assignee)!;
        expect(playerView(g, subs, traitor.id).sideMission?.text).toBe(live!.mission.traitorText);
      }
    }
  });
});

describe("Heads Up: the relay", () => {
  it("runs on the relay with the Heads Up deck, three teams, and castle-room names", () => {
    const env = headsUp();
    const c = cs(env);
    expect(env.g.missionId).toBe("headsup");
    expect(env.g.usedMissions).toContain("headsup");
    expect(env.g.usedMissions).not.toContain("charades");
    expect(c.status).toBe("rules");
    expect(c.mission).toBe("headsup");
    expect([...c.deck].sort()).toEqual([...HEADSUP_WORDS].sort());
    expect(c.deck.some((w) => CHARADES_TITLES.includes(w))).toBe(false);
    expect(c.order).toHaveLength(3);
    for (const t of c.order) expect(CHARADES_TEAM_NAMES).toContain(t);
    expect(cs(headsUp(60)).seconds).toBe(60);
  });

  it("needs three teams", () => {
    const env = playing(NIGHT2);
    env.act({ type: "mission.pick", id: "headsup" });
    env.act({ type: "teams.deal", count: 2 });
    expect(() => env.act({ type: "charades.start" })).toThrow(/three teams/i);
  });

  it("scores, passes, and ends with Shields for the winners and the Dagger for one runner-up", () => {
    const env = headsUp();
    const scores = [3, 1, 0];
    for (let t = 0; t < 3; t++) {
      env.act({ type: t === 0 ? "charades.begin" : "charades.nextTeam" });
      env.act({ type: "charades.go" }, T0);
      env.act({ type: "charades.pass" }, T0 + 500);
      for (let i = 0; i < scores[t]; i++) env.act({ type: "charades.got" }, T0 + 1_000 + i);
      env.act({ type: "charades.endTurn" }, T0 + 5_000);
    }
    const [first, second] = cs(env).order;
    env.act({ type: "charades.finish" });
    expect(cs(env).status).toBe("done");
    expect(cs(env).winner).toBe(first);
    expect(env.g.missionWinner).toBe(first);
    expect(env.g.missionSecond).toBe(second);
    const winners = env.g.teams.find((t) => t.name === first)!.members;
    expect(winners.every((id) => env.g.players.find((p) => p.id === id)!.shield)).toBe(true);
    const dagger = env.g.players.filter((p) => p.dagger);
    expect(dagger).toHaveLength(1);
    expect(env.g.teams.find((t) => t.name === second)!.members).toContain(dagger[0].id);
  });

  it("goes to a tiebreak on a tie for first", () => {
    const env = headsUp();
    for (let t = 0; t < 3; t++) {
      env.act({ type: t === 0 ? "charades.begin" : "charades.nextTeam" });
      env.act({ type: "charades.go" }, T0);
      if (t < 2) env.act({ type: "charades.got" }, T0 + 1_000);
      env.act({ type: "charades.endTurn" }, T0 + 5_000);
    }
    env.act({ type: "charades.finish" });
    expect(cs(env).status).toBe("tiebreak");
    expect(cs(env).tied).toHaveLength(2);
    expect(env.g.log.at(-1)!.t).toMatch(/^Heads Up: /);
  });

  it("never puts a word on a phone", () => {
    const env = headsUp();
    env.act({ type: "charades.begin" });
    env.act({ type: "charades.go" }, T0);
    for (let i = 0; i < 8; i++) {
      const word = cs(env).current!;
      for (const p of env.g.players) {
        const json = JSON.stringify(playerView(env.g, subs, p.id));
        expect(json).not.toContain(JSON.stringify(word));
        expect(json).not.toContain(word);
        for (const d of cs(env).deck.slice(0, 5)) expect(json).not.toContain(JSON.stringify(d));
      }
      env.act({ type: i % 2 ? "charades.pass" : "charades.got" }, T0 + 1_000);
    }
  });

  it("labels every screen Heads Up", () => {
    const env = headsUp();
    const rules = hostView(env.g, subs);
    expect(rules.script!.lines).toEqual(headsUpRules(cs(env).seconds));
    expect(tvView(env.g, subs).charades!.mission).toBe("headsup");
    env.act({ type: "charades.begin" });
    env.act({ type: "charades.go" }, T0);
    const p = env.g.players[0];
    expect(playerView(env.g, subs, p.id).task).toEqual({
      kind: "wait", title: "Heads Up", msg: "Eyes on the TV. If you're the guesser, turn around and don't look.",
    });
    expect(() => env.act({ type: "timer.toggle" }, T0 + 1_000)).toThrow(/Heads Up clock/);
    expect(() => env.act({ type: "mission.pick", id: "tune" })).toThrow(/Finish Heads Up first/);
    expect(() => env.act({ type: "teams.deal", count: 3 })).toThrow(/Heads Up is running/);
    expect(hostView({ ...env.g, undo: { depth: 1, last: "charades.start" } }, subs).undoLabel).toBe("Undo: Start Heads Up");
  });

  it("reads Heads Up's own mission lines before the relay starts", () => {
    const env = playing(NIGHT2);
    env.act({ type: "mission.pick", id: "headsup" });
    const lines = hostView(env.g, subs).script!.lines;
    for (const l of MISSION_LINES.headsup) expect(lines).toContain(l);
    expect(lines.join(" ")).not.toContain(MISSION_LINES.charades[0]);
  });

  it("pack 1's relay is still the Charades Relay", () => {
    const env = playing(NIGHT1);
    env.act({ type: "mission.pick", id: "charades" });
    env.act({ type: "teams.deal", count: 3 });
    env.act({ type: "charades.start" });
    expect(env.g.charades).not.toHaveProperty("mission");
    expect([...cs(env).deck].sort()).toEqual([...CHARADES_TITLES].sort());
    expect(active(env)).toBe(cs(env).order[0]);
  });
});
