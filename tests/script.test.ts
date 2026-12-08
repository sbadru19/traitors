import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/content";
import { sideMissionsFor } from "@/lib/packs";
const SIDE_MISSIONS = sideMissionsFor(DEFAULT_SETTINGS);
import { newGame } from "@/lib/engine";
import { AWARDS_OUT, DEAL, eulogy, EULOGIES, sendoff, SENDOFFS, MISSION_INTRO, MISSION_LINES, OPENERS, pick, WELCOME } from "@/lib/script";
import { emptySubs, type GameState } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

const NAMES = ["Avery", "Blake", "Casey Lee", "Dana", "Guest Five", "Guest Six", "Eli", "Frankie"];

/** A game in play with every role dealt; tests then set the moment they need. */
function game(round = 1): GameState {
  const g = newGame("game1", NAMES, seeded());
  g.phase = "play";
  g.round = round;
  g.players.forEach((p, i) => (p.role = i < 2 ? "traitor" : "faithful"));
  return g;
}
const id = (g: GameState, name: string) => g.players.find((p) => p.name === name)!.id;

/** Breakfast with `revealed` taps already made: the first `revealed` victims are on the TV and out. */
function breakfast(g: GameState, murdered: string[], saved: string[] = [], revealed = 0) {
  g.step = "breakfast";
  g.lastNight = { round: g.round, murdered: murdered.map((n) => id(g, n)), saved: saved.map((n) => id(g, n)), recruit: false };
  g.breakfastRevealed = revealed;
  for (const n of murdered.slice(0, revealed)) {
    const p = g.players.find((x) => x.name === n)!;
    p.status = "murdered";
    p.out = { r: g.round, how: "murdered" };
  }
  return g;
}

function banished(g: GameState, name: string, revealed = false) {
  g.step = "roundtable";
  const p = g.players.find((x) => x.name === name)!;
  p.status = "banished";
  p.out = { r: g.round, how: "banished" };
  g.rt.banishedId = p.id;
  g.rt.stage = revealed ? "revealed" : "banished";
  g.rt.count = 1;
  return g;
}

describe("pick", () => {
  it("rotates through the list and wraps, including negative indexes", () => {
    const l = ["a", "b", "c"];
    expect([0, 1, 2, 3, 4].map((n) => pick(l, n))).toEqual(["a", "b", "c", "a", "b"]);
    expect(pick(l, -1)).toBe("c");
  });
});

describe("host script", () => {
  it("breakfast before the first reveal: the opener alone, then reveal the first murder", () => {
    const sc = hostView(breakfast(game(2), ["Dana", "Guest Five"], []), emptySubs()).script!;
    expect(sc).toEqual({ title: "Read aloud", lines: [pick(OPENERS.breakfastBefore, 0)], cue: "Then reveal the first murder." });
    const one = hostView(breakfast(game(2), ["Dana"], ["Eli"]), emptySubs()).script!;
    expect(one).toEqual({ title: "Read aloud", lines: [pick(OPENERS.breakfastBefore, 0)], cue: "Then reveal the murder." });
  });

  it("breakfast, one eulogy per reveal while that name is on the TV, the after-line with the last", () => {
    const g1 = breakfast(game(2), ["Dana", "Guest Five"], [], 1);
    const first = hostView(g1, emptySubs()).script!;
    expect(first).toEqual({ title: "Read aloud", lines: [eulogy("Dana", g1.fireId, 0)], cue: "Then reveal the second murder." });
    const g2 = breakfast(game(2), ["Dana", "Guest Five"], [], 2);
    const second = hostView(g2, emptySubs()).script!;
    // The second victim of the night hears the next line in the list, never the first one again.
    expect(second).toEqual({ title: "Read aloud", lines: [eulogy("Guest Five", g2.fireId, 1), pick(OPENERS.breakfastAfterPlural, 2)], cue: null });
    expect(eulogy("X", g2.fireId, 1)).not.toBe(eulogy("X", g2.fireId, 0));
    // One victim and a Shield that held the other seat: the eulogy, the Shield line, the single after-line.
    const g3 = breakfast(game(2), ["Dana"], ["Eli"], 1);
    const one = hostView(g3, emptySubs()).script!;
    expect(one).toEqual({
      title: "Read aloud",
      lines: [eulogy("Dana", g3.fireId, 0), pick(OPENERS.shieldHeld, 2), pick(OPENERS.breakfastAfterSingle, 2)],
      cue: null,
    });
  });

  it("breakfast with nobody murdered: one reveal, as before", () => {
    const before = hostView(breakfast(game(2), [], ["Dana"]), emptySubs()).script!;
    expect(before).toEqual({
      title: "Read before you reveal",
      lines: [pick(OPENERS.breakfastBefore, 0), pick(OPENERS.shieldHeld, 2)],
      cue: "Then tap Reveal breakfast on the TV.",
    });
    const none = hostView(breakfast(game(1), [], ["Dana"], 1), emptySubs()).script!;
    expect(none.lines).toEqual([pick(OPENERS.shieldHeld, 2)]);
    expect(none.cue).toBeNull();
    expect(hostView(breakfast(game(1), [], [], 1), emptySubs()).script).toBeNull();
  });

  it("breakfast views: only the victims revealed so far reach the TV, the phones, and the host result", () => {
    const g = breakfast(game(2), ["Dana", "Eli"], [], 1);
    const [dana, eli] = g.lastNight!.murdered;
    const subs = emptySubs();
    const hv = hostView(g, subs);
    expect(hv.breakfast).toEqual({ revealed: 1, total: 2, done: false, result: { round: 2, murdered: [dana], shieldHeld: false, recruit: false } });
    const tv = tvView(g, subs);
    expect(tv.breakfast).toEqual({ revealed: 1, result: { round: 2, murdered: [dana], shieldHeld: false, recruit: false } });
    expect(tv.players.find((p) => p.id === eli)!.status).toBe("alive");
    expect(playerView(g, subs, dana).task.kind).toBe("ghost");
    expect(playerView(g, subs, eli).task.kind).toBe("wait");
    for (const p of g.players) expect(playerView(g, subs, p.id).players.find((x) => x.id === eli)!.status).toBe("alive");
  });

  it("round table discuss: opener, plus the side mission's table line while it is live", () => {
    const g = game(2);
    g.step = "roundtable";
    g.side = { round: 2, assignee: g.players[0].id, used: false };
    const sc = hostView(g, emptySubs()).script!;
    expect(sc.lines).toEqual([pick(OPENERS.roundTable, 1), SIDE_MISSIONS[0].tableLine]);
    expect(sc.cue).toBe("Start the timer.");
    g.side.used = true;
    expect(hostView(g, emptySubs()).script!.lines).toEqual([pick(OPENERS.roundTable, 1)]);
    // Round 3's toast: the host asks the room with its own table line.
    const r3 = game(3);
    r3.step = "roundtable";
    r3.side = { round: 3, assignee: r3.players[1].id, used: false };
    expect(hostView(r3, emptySubs()).script!.lines).toEqual([pick(OPENERS.roundTable, 2), SIDE_MISSIONS[1].tableLine]);
    const r4 = game(4);
    r4.step = "roundtable";
    expect(hostView(r4, emptySubs()).script!.lines).toEqual([pick(OPENERS.roundTable, 3)]);
  });

  it("banished: the send-off before the reveal, the after-line once revealed", () => {
    const g = banished(game(1), "Blake");
    const before = hostView(g, emptySubs()).script!;
    expect(before.title).toBe("Read before you reveal");
    expect(before.lines).toEqual([pick(OPENERS.banishBefore, 1), sendoff("Blake", g.fireId, 0), pick(OPENERS.banishRevealCue, 1)]);
    expect(before.cue).toBe("Then tap Reveal allegiance.");

    g.rt.stage = "revealed";
    const after = hostView(g, emptySubs()).script!;
    expect(after.lines).toEqual([pick(OPENERS.wasTraitorAfter, 1)]);
    expect(after.cue).toBeNull();
    expect(after.lines.join(" ")).not.toContain(sendoff("Blake", g.fireId, 0));

    const f = banished(game(1), "Guest Six");
    expect(hostView(f, emptySubs()).script!.lines[1]).toBe(sendoff("Guest Six", f.fireId, 0));
    f.rt.stage = "revealed";
    expect(hostView(f, emptySubs()).script!.lines).toEqual([pick(OPENERS.wasFaithfulAfter, 1)]);
  });

  it("night, fire, and game over each get their line", () => {
    const n = game(3);
    n.step = "night";
    expect(hostView(n, emptySubs()).script).toEqual({
      title: "Read aloud", lines: [pick(OPENERS.night, 2)], cue: "Seal the night when everyone has locked in.",
    });
    const f = game(4);
    f.step = "fire";
    expect(hostView(f, emptySubs()).script!.lines).toEqual([pick(OPENERS.fire, 0)]);
    const o = game();
    o.phase = "over";
    o.winner = "traitors";
    expect(hostView(o, emptySubs()).script!.lines).toEqual([OPENERS.winTraitors[0]]);
    o.winner = "faithful";
    expect(hostView(o, emptySubs()).script!.lines).toEqual([OPENERS.winFaithful[0]]);
  });

  it("lobby reads the welcome, reveal reads the deal, a picked mission reads its intro", () => {
    const g = game();
    g.step = "mission";
    g.missionId = null;
    expect(hostView(g, emptySubs()).script).toBeNull();
    g.missionId = "flipcup";
    expect(hostView(g, emptySubs()).script!.lines).toEqual([...MISSION_INTRO, ...MISSION_LINES.flipcup]);
    g.missionWinner = "Oak";
    expect(hostView(g, emptySubs()).script!.lines).toEqual([AWARDS_OUT]);
    g.phase = "reveal";
    expect(hostView(g, emptySubs()).script!.lines).toEqual(DEAL);
    expect(hostView(newGame("g2", NAMES, seeded()), emptySubs()).script!.lines).toEqual(WELCOME);
  });

  it("never puts the script or dossier text on the TV or any phone", () => {
    const moments: GameState[] = [
      breakfast(game(2), ["Dana", "Eli"], ["Frankie"]),
      breakfast(game(2), ["Dana", "Eli"], [], 1),
      breakfast(game(2), ["Dana", "Eli"], [], 2),
      banished(game(1), "Blake"),
      banished(game(1), "Blake", true),
    ];
    const dossierText = ["Dana", "Eli", "Frankie", "Blake"].flatMap((n) => [...EULOGIES, ...SENDOFFS].map((line) => line(n)));
    for (const g of moments) {
      const subs = emptySubs();
      expect(hostView(g, subs).script).not.toBeNull();
      const screens = [tvView(g, subs), ...g.players.map((p) => playerView(g, subs, p.id))];
      for (const s of screens) {
        expect("script" in s).toBe(false);
        const json = JSON.stringify(s);
        for (const t of dossierText) expect(json).not.toContain(t);
      }
    }
  });
});

describe("eulogies and send-offs", () => {
  it("never reads the same line twice in a night, and starts each game somewhere of its own", () => {
    for (const [list, read] of [[EULOGIES, eulogy], [SENDOFFS, sendoff]] as const) {
      const night = list.map((_, k) => read("Sam", "game-a", k));
      expect(new Set(night).size).toBe(list.length);
      expect(read("Sam", "game-a", list.length)).toBe(night[0]);
    }
    const starts = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((seed) => eulogy("Sam", seed, 0)));
    expect(starts.size).toBeGreaterThan(1);
  });

  it("keeps every line short, opening on the name, with nothing about the guest but the name", () => {
    for (const line of [...EULOGIES, ...SENDOFFS]) {
      const text = line("Sam");
      expect(text.startsWith("Sam. ")).toBe(true);
      expect(text.length).toBeLessThanOrEqual(170);
      expect(text).not.toMatch(/\b(he|she|his|her|him)\b/i);
    }
  });

  it("never says what a banished guest was before the reveal", () => {
    for (const line of SENDOFFS) expect(line("Sam")).not.toMatch(/\b(Faithful|Traitor)\b/);
  });
});
