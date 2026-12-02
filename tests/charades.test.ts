import { describe, expect, it } from "vitest";
import { CHARADES_RULES, CHARADES_SECONDS, CHARADES_TITLES } from "@/lib/charades";
import { applyHost, GameError, newGame } from "@/lib/engine";
import { hostActionSchema } from "@/lib/schemas";
import { emptySubs, type GameState, type HostAction } from "@/lib/types";
import { hostView, playerView, tvView } from "@/lib/views";

const NAMES = Array.from({ length: 20 }, (_, i) => `Guest ${i + 1}`);
const T0 = 1_000_000;
const subs = emptySubs();

function seeded(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

/** A running game in the Mission step, ready for teams. */
function playing(seed = 7) {
  const rng = seeded(seed);
  let g = newGame("game1", NAMES, rng);
  const act = (a: HostAction, now = T0) => (g = applyHost(g, subs, a, rng, now).state);
  act({ type: "deal" });
  act({ type: "start" });
  act({ type: "begin" });
  return { get g() { return g; }, set g(x: GameState) { g = x; }, act, rng };
}

/** Three teams dealt and the rules on screen. */
function started(seconds?: number, seed = 7) {
  const env = playing(seed);
  env.act({ type: "mission.pick", id: "charades" });
  env.act({ type: "teams.deal", count: 3 });
  env.act(seconds === undefined ? { type: "charades.start" } : { type: "charades.start", seconds });
  return env;
}
type Env = ReturnType<typeof started>;
const cs = (env: Env) => env.g.charades!;
const active = (env: Env) => cs(env).order[cs(env).turnIndex];
/** What the host's Undo button says once the service has recorded `type` as the last action. */
const undoLabelAfter = (env: Env, type: HostAction["type"]) => hostView({ ...env.g, undo: { depth: 1, last: type } }, subs).undoLabel;
/** Begin (from the rules or the tiebreak) or Next team, then Start the clock: the turn is on. */
function play(env: Env, at = T0, from: "charades.begin" | "charades.nextTeam" = "charades.begin") {
  env.act({ type: from }, at);
  env.act({ type: "charades.go" }, at);
}

describe("charades: starting", () => {
  it("needs three dealt teams", () => {
    const env = playing();
    expect(() => env.act({ type: "charades.start" })).toThrow(GameError);
    env.act({ type: "teams.deal", count: 2 });
    expect(() => env.act({ type: "charades.start" })).toThrow(/three teams/i);
  });

  it("shows the rules, shuffles every title into the deck, and defaults to 90 seconds", () => {
    const env = started();
    const c = cs(env);
    expect(c.status).toBe("rules");
    expect(c.seconds).toBe(CHARADES_SECONDS);
    expect([...c.deck].sort()).toEqual([...CHARADES_TITLES].sort());
    expect(c.deck).not.toEqual(CHARADES_TITLES);
    expect(c.order).toEqual(env.g.teams.map((t) => t.name));
    expect(c.current).toBeNull();
    expect(Object.values(c.scores)).toEqual([0, 0, 0]);
    expect(env.g.missionId).toBe("charades");
  });

  it("lets the host pick 60, 90, or 120 seconds and nothing else", () => {
    expect(cs(started(60)).seconds).toBe(60);
    expect(cs(started(120)).seconds).toBe(120);
    expect(() => started(75)).toThrow(GameError);
    expect(hostActionSchema.safeParse({ type: "charades.start", seconds: 120 }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "charades.start", seconds: 75 }).success).toBe(false);
  });

  it("won't re-deal the teams in the middle of a relay", () => {
    const env = started();
    expect(() => env.act({ type: "teams.deal", count: 3 })).toThrow(/charades/i);
  });
});

describe("charades: a turn", () => {
  it("begins with one title and a running clock the TV and host share", () => {
    const env = started();
    const top = cs(env).deck[0];
    env.act({ type: "charades.begin" }, T0 - 20_000);
    env.act({ type: "charades.go" }, T0);
    const c = cs(env);
    expect(c.status).toBe("turn");
    expect(c.turnIndex).toBe(0);
    expect(c.current).toBe(top);
    expect(c.deck).not.toContain(top);
    expect(c.endsAt).toBe(T0 + 90_000);
    expect(env.g.timer).toEqual({ running: true, endsAt: T0 + 90_000, remainingMs: 90_000 });
  });

  it("scores Got it and moves on to a new title", () => {
    const env = started();
    play(env, T0);
    const first = cs(env).current;
    env.act({ type: "charades.got" }, T0 + 5_000);
    expect(cs(env).scores[active(env)]).toBe(1);
    expect(cs(env).current).not.toBe(first);
  });

  it("sends a passed title to the back of that team's own pile, and no other", () => {
    const env = started();
    play(env, T0);
    const team = active(env);
    const passed = cs(env).current!;
    env.act({ type: "charades.pass" }, T0 + 1_000);
    const c = cs(env);
    expect(c.scores[team]).toBe(0);
    expect(c.pile[team]).toEqual([passed]);
    for (const other of c.order.filter((t) => t !== team)) expect(c.pile[other]).toEqual([]);
    expect(c.deck).not.toContain(passed);
    expect(c.current).not.toBe(passed);
  });

  it("serves a team its own passed titles once the deck runs dry", () => {
    const env = started();
    play(env, T0);
    const team = active(env);
    const passed = cs(env).current!;
    env.act({ type: "charades.pass" }, T0 + 1_000);
    // Run the deck down to nothing.
    while (cs(env).deck.length) env.act({ type: "charades.got" }, T0 + 2_000);
    expect(cs(env).current).not.toBe(passed);
    env.act({ type: "charades.got" }, T0 + 2_000);
    expect(cs(env).current).toBe(passed);
    expect(cs(env).pile[team]).toEqual([]);
  });

  it("ends the turn without a point when Got it lands after the clock", () => {
    const env = started();
    play(env, T0);
    const team = active(env);
    env.act({ type: "charades.got" }, T0 + 1_000);
    const late = cs(env).current!;
    env.act({ type: "charades.got" }, T0 + 90_000 + 5_000);
    const c = cs(env);
    expect(c.status).toBe("between");
    expect(c.scores[team]).toBe(1);
    expect(c.current).toBeNull();
    expect(c.endsAt).toBeNull();
    // The title the room saw goes back to that team only, never to the next team.
    expect(c.pile[team]).toContain(late);
    expect(env.g.timer).toEqual({ running: false, endsAt: null, remainingMs: 0 });
  });

  it("ends the turn on a late Pass too", () => {
    const env = started();
    play(env, T0);
    env.act({ type: "charades.pass" }, T0 + 120_000);
    expect(cs(env).status).toBe("between");
  });

  it("lets the host end the turn, then start the next team", () => {
    const env = started();
    play(env, T0);
    env.act({ type: "charades.endTurn" }, T0 + 30_000);
    expect(cs(env).status).toBe("between");
    expect(() => env.act({ type: "charades.got" }, T0 + 31_000)).toThrow(GameError);
    play(env, T0 + 40_000, "charades.nextTeam");
    expect(cs(env).status).toBe("turn");
    expect(cs(env).turnIndex).toBe(1);
    expect(cs(env).endsAt).toBe(T0 + 40_000 + 90_000);
  });

  it("never hands one team a title another team has already seen", () => {
    const env = started();
    const seenBy: Record<string, Set<string>> = {};
    const note = () => {
      const c = cs(env);
      if (c.current) (seenBy[active(env)] ??= new Set()).add(c.current);
    };
    for (let turn = 0; turn < 3; turn++) {
      const t = T0 + turn * 100_000;
      play(env, t, turn === 0 ? "charades.begin" : "charades.nextTeam");
      note();
      for (let i = 0; i < 6; i++) {
        env.act({ type: i % 3 === 2 ? "charades.pass" : "charades.got" }, t + 1_000);
        note();
      }
      env.act({ type: "charades.endTurn" }, t + 2_000);
    }
    const teams = Object.keys(seenBy);
    expect(teams).toHaveLength(3);
    for (const a of teams) for (const b of teams) if (a !== b) for (const title of seenBy[a]) expect(seenBy[b].has(title)).toBe(false);
  });
});

/** Plays every team's turn, scoring `scores[i]` titles for team i. */
function playAll(env: Env, scores: number[], start = T0) {
  for (let i = 0; i < scores.length; i++) {
    const t = start + i * 100_000;
    play(env, t, i === 0 ? "charades.begin" : "charades.nextTeam");
    for (let n = 0; n < scores[i]; n++) env.act({ type: "charades.got" }, t + 1_000);
    env.act({ type: "charades.endTurn" }, t + 2_000);
  }
}

describe("charades: finishing", () => {
  it("can't finish before every team has played, or start a fourth turn", () => {
    const env = started();
    playAll(env, [1, 2]);
    expect(() => env.act({ type: "charades.finish" })).toThrow(GameError);
    const env2 = started();
    playAll(env2, [1, 2, 3]);
    expect(() => env2.act({ type: "charades.nextTeam" })).toThrow(GameError);
  });

  it("Shields every alive member of the winning team and gives the Dagger to one of the runner-up", () => {
    const env = started();
    playAll(env, [1, 3, 2]);
    env.act({ type: "charades.finish" });
    const c = cs(env);
    const winner = c.order[1];
    const second = c.order[2];
    expect(c.status).toBe("done");
    expect(c.winner).toBe(winner);
    expect(env.g.missionWinner).toBe(winner);
    expect(env.g.missionSecond).toBe(second);
    expect(env.g).not.toHaveProperty("pot");
    const shielded = env.g.players.filter((p) => p.shield).map((p) => p.id);
    expect(shielded.sort()).toEqual([...env.g.teams.find((t) => t.name === winner)!.members].sort());
    const dagger = env.g.players.filter((p) => p.dagger);
    expect(dagger).toHaveLength(1);
    expect(env.g.teams.find((t) => t.name === second)!.members).toContain(dagger[0].id);
  });

  it("settles a tie for second at random among the tied teams", () => {
    const env = started();
    playAll(env, [4, 2, 2]);
    env.act({ type: "charades.finish" });
    const order = cs(env).order;
    expect(env.g.missionWinner).toBe(order[0]);
    expect([order[1], order[2]]).toContain(env.g.missionSecond);
  });

  it("sends a tie for first to a 30-second tiebreak between the tied teams, then crowns one", () => {
    const env = started();
    playAll(env, [2, 3, 3]);
    const [, b, c3] = cs(env).order;
    env.act({ type: "charades.finish" });
    let c = cs(env);
    expect(c.status).toBe("tiebreak");
    expect(c.tied).toEqual([b, c3]);
    expect(c.winner).toBeNull();
    expect(env.g.missionWinner).toBeNull();

    const t = T0 + 1_000_000;
    play(env, t);
    c = cs(env);
    expect(c.status).toBe("turn");
    expect(c.order[c.turnIndex]).toBe(b);
    expect(c.endsAt).toBe(t + 30_000);
    env.act({ type: "charades.endTurn" }, t + 10_000);
    play(env, t + 20_000, "charades.nextTeam");
    expect(active(env)).toBe(c3);
    env.act({ type: "charades.got" }, t + 21_000);
    env.act({ type: "charades.endTurn" }, t + 22_000);
    expect(() => env.act({ type: "charades.nextTeam" }, t + 23_000)).toThrow(GameError);
    env.act({ type: "charades.finish" });
    c = cs(env);
    expect(c.status).toBe("done");
    expect(c.winner).toBe(c3);
    expect(env.g.missionWinner).toBe(c3);
    expect(env.g.teams.find((x) => x.name === c3)!.members).toContain(env.g.players.find((p) => p.shield)!.id);
  });

  it("leaves every screen once the Round Table opens", () => {
    const env = started();
    playAll(env, [1, 3, 2]);
    env.act({ type: "charades.finish" });
    env.act({ type: "goto.roundtable" });
    expect(tvView(env.g, subs).stage).toBe("roundtable.discuss");
    expect(tvView(env.g, subs).charades).toBeNull();
    const v = playerView(env.g, subs, env.g.players[0].id);
    expect(v.charades).toBeNull();
    expect(v.task).not.toMatchObject({ title: "Charades" });
  });

  it("won't let the host's own timer buttons fight the turn clock", () => {
    const env = started();
    play(env, T0);
    expect(() => env.act({ type: "timer.toggle" }, T0 + 1_000)).toThrow(/clock/);
    expect(() => env.act({ type: "mission.pick", id: "flipcup" })).toThrow(/Charades/);
  });
});

describe("charades: who sees what", () => {
  it("never puts the title on a phone", () => {
    const env = started();
    play(env, T0);
    for (let i = 0; i < 5; i++) {
      const title = cs(env).current!;
      for (const p of env.g.players) {
        const json = JSON.stringify(playerView(env.g, subs, p.id));
        expect(json).not.toContain(title);
        for (const d of cs(env).deck.slice(0, 5)) expect(json).not.toContain(JSON.stringify(d));
      }
      env.act({ type: i % 2 ? "charades.pass" : "charades.got" }, T0 + 1_000);
    }
  });

  it("gives each phone its team, the active team, and the scores, and the Charades wait card", () => {
    const env = started();
    play(env, T0);
    env.act({ type: "charades.got" }, T0 + 1_000);
    const p = env.g.players[0];
    const v = playerView(env.g, subs, p.id);
    const mine = env.g.teams.find((t) => t.members.includes(p.id))!.name;
    expect(v.charades).toEqual({ myTeam: mine, status: "turn", activeTeam: active(env), scores: cs(env).scores });
    expect(v.task).toEqual({
      kind: "wait", title: "Charades", msg: "Eyes on the TV. If you're the guesser, turn around and don't look.",
    });
    expect(v.mission).toBeNull();
    expect(v.myTeam?.name).toBe(mine);
  });

  it("shows the TV the title but never the deck or what's in the piles", () => {
    const env = started();
    play(env, T0);
    env.act({ type: "charades.pass" }, T0 + 1_000);
    const team = active(env);
    const passed = cs(env).pile[team][0];
    const tv = tvView(env.g, subs);
    expect(tv.charades!.current).toBe(cs(env).current);
    expect(tv.charades).not.toHaveProperty("deck");
    expect(tv.charades!.pile[team]).toBe(1);
    const json = JSON.stringify(tv);
    expect(json).not.toContain(passed);
    for (const d of cs(env).deck) expect(json).not.toContain(JSON.stringify(d));
    expect(tv.stage).toBe("charades");
  });

  it("gives the host everything, and the rules to read aloud before the first turn", () => {
    const env = started();
    const h = hostView(env.g, subs);
    expect(h.charades!.deck).toHaveLength(CHARADES_TITLES.length);
    expect(h.script).toEqual({ title: "Read aloud", lines: CHARADES_RULES, cue: "Then tap Begin turn." });
    expect(tvView(env.g, subs)).not.toHaveProperty("script");
    play(env, T0);
    expect(hostView(env.g, subs).charades!.current).toBe(cs(env).current);
  });

  it("reads the clock the host picked, not the default", () => {
    const lines = hostView(started(60).g, subs).script!.lines;
    expect(lines).toHaveLength(CHARADES_RULES.length);
    expect(lines.at(-1)).toMatch(/^60 seconds per team\./);
    expect(lines.join(" ")).not.toContain("90 seconds");
  });
});

describe("charades: the ready screen", () => {
  it("Begin turn readies the first team: no title drawn, no clock running", () => {
    const env = started(60);
    const deck = [...cs(env).deck];
    env.act({ type: "charades.begin" }, T0);
    const c = cs(env);
    expect(c.status).toBe("ready");
    expect(c.turnIndex).toBe(0);
    expect(c.current).toBeNull();
    expect(c.endsAt).toBeNull();
    expect(c.deck).toEqual(deck);
    expect(env.g.timer).toBeNull();
    expect(() => env.act({ type: "charades.got" }, T0 + 1_000)).toThrow(GameError);
    expect(() => env.act({ type: "charades.endTurn" }, T0 + 1_000)).toThrow(GameError);
  });

  it("Start the clock draws the first title and starts the timer at that moment", () => {
    const env = started(60);
    env.act({ type: "charades.begin" }, T0);
    const top = cs(env).deck[0];
    env.act({ type: "charades.go" }, T0 + 45_000);
    const c = cs(env);
    expect(c.status).toBe("turn");
    expect(c.current).toBe(top);
    expect(c.endsAt).toBe(T0 + 45_000 + 60_000);
    expect(env.g.timer).toEqual({ running: true, endsAt: T0 + 105_000, remainingMs: 60_000 });
    expect(() => env.act({ type: "charades.go" }, T0 + 46_000)).toThrow(GameError);
  });

  it("only starts the clock from the ready screen", () => {
    const env = started();
    expect(() => env.act({ type: "charades.go" }, T0)).toThrow(GameError);
    play(env, T0);
    env.act({ type: "charades.endTurn" }, T0 + 5_000);
    expect(() => env.act({ type: "charades.go" }, T0 + 6_000)).toThrow(GameError);
    expect(hostActionSchema.safeParse({ type: "charades.go" }).success).toBe(true);
  });

  it("Next team readies the next team without drawing", () => {
    const env = started();
    play(env, T0);
    env.act({ type: "charades.endTurn" }, T0 + 5_000);
    env.act({ type: "charades.nextTeam" }, T0 + 6_000);
    const c = cs(env);
    expect(c.status).toBe("ready");
    expect(c.turnIndex).toBe(1);
    expect(c.current).toBeNull();
    expect(env.g.timer).toBeNull();
    env.act({ type: "charades.go" }, T0 + 20_000);
    expect(cs(env).endsAt).toBe(T0 + 20_000 + 90_000);
  });

  it("readies each tied team before its tiebreak turn, at 30 seconds", () => {
    const env = started();
    playAll(env, [2, 3, 3]);
    const [, b] = cs(env).order;
    env.act({ type: "charades.finish" });
    const t = T0 + 1_000_000;
    env.act({ type: "charades.begin" }, t);
    let c = cs(env);
    expect(c.status).toBe("ready");
    expect(c.order[c.turnIndex]).toBe(b);
    expect(c.tied).toHaveLength(2);
    expect(c.current).toBeNull();
    expect(env.g.timer).toBeNull();
    env.act({ type: "charades.go" }, t + 9_000);
    c = cs(env);
    expect(c.status).toBe("turn");
    expect(c.endsAt).toBe(t + 9_000 + 30_000);
  });

  it("tells the team that's up to pick a guesser, and nobody else", () => {
    const env = started();
    env.act({ type: "charades.begin" }, T0);
    const up = active(env);
    for (const p of env.g.players) {
      const v = playerView(env.g, subs, p.id);
      const mine = env.g.teams.find((t) => t.members.includes(p.id))!.name;
      expect(v.charades).toMatchObject({ myTeam: mine, status: "ready", activeTeam: up });
      expect(v.task).toEqual(
        mine === up
          ? { kind: "wait", title: "Charades", msg: "You're up. Pick your guesser." }
          : { kind: "wait", title: "Charades", msg: "Eyes on the TV. If you're the guesser, turn around and don't look." },
      );
      expect(v.myTeam?.name).toBe(mine);
    }
  });

  it("gives the host the line to read while the team gets in position", () => {
    const env = started();
    env.act({ type: "charades.begin" }, T0);
    const up = active(env);
    expect(hostView(env.g, subs).script).toEqual({
      title: "Read aloud",
      lines: [`Team ${up}, get in position. Guesser with their back to the TV. Start the clock when they're set.`],
      cue: null,
    });
    expect(undoLabelAfter(env, "charades.begin")).toBe("Undo: Begin the turn");
    env.act({ type: "charades.go" }, T0 + 1_000);
    expect(undoLabelAfter(env, "charades.go")).toBe("Undo: Start the clock");
  });
});

describe("charades: pausing a turn", () => {
  it("freezes the time left, and Resume carries on from it", () => {
    const env = started(60);
    play(env, T0);
    env.act({ type: "charades.pause" }, T0 + 20_000);
    let c = cs(env);
    expect(c.status).toBe("turn");
    expect(c.endsAt).toBeNull();
    expect(c.pausedMs).toBe(40_000);
    expect(env.g.timer).toEqual({ running: false, endsAt: null, remainingMs: 40_000 });
    expect(undoLabelAfter(env, "charades.pause")).toBe("Undo: Pause the clock");
    // Five minutes of argument later, the clock still has 40 seconds.
    env.act({ type: "charades.resume" }, T0 + 320_000);
    c = cs(env);
    expect(c.pausedMs).toBeNull();
    expect(c.endsAt).toBe(T0 + 360_000);
    expect(env.g.timer).toEqual({ running: true, endsAt: T0 + 360_000, remainingMs: 40_000 });
    expect(undoLabelAfter(env, "charades.resume")).toBe("Undo: Resume the clock");
  });

  it("keeps the title up, takes Got it and Pass, and never ends the turn on its own while paused", () => {
    const env = started(60);
    play(env, T0);
    const team = active(env);
    const title = cs(env).current;
    env.act({ type: "charades.pause" }, T0 + 50_000);
    expect(cs(env).current).toBe(title);
    expect(tvView(env.g, subs).charades!.current).toBe(title);
    // Long past where the clock would have run out.
    env.act({ type: "charades.got" }, T0 + 200_000);
    env.act({ type: "charades.pass" }, T0 + 210_000);
    const c = cs(env);
    expect(c.status).toBe("turn");
    expect(c.scores[team]).toBe(1);
    expect(c.pausedMs).toBe(10_000);
    expect(c.current).not.toBeNull();
    // Resumed, the last ten seconds still run out.
    env.act({ type: "charades.resume" }, T0 + 300_000);
    env.act({ type: "charades.got" }, T0 + 300_000 + 12_000);
    expect(cs(env).status).toBe("between");
    expect(cs(env).scores[team]).toBe(1);
  });

  it("only pauses a running turn, and only resumes a paused one", () => {
    const env = started();
    expect(() => env.act({ type: "charades.pause" }, T0)).toThrow(GameError);
    play(env, T0);
    expect(() => env.act({ type: "charades.resume" }, T0 + 1_000)).toThrow(GameError);
    env.act({ type: "charades.pause" }, T0 + 1_000);
    expect(() => env.act({ type: "charades.pause" }, T0 + 2_000)).toThrow(GameError);
    expect(() => env.act({ type: "timer.toggle" }, T0 + 2_000)).toThrow(/clock/);
    expect(() => env.act({ type: "charades.pause" }, T0 + 2_000)).toThrow(GameError);
    expect(hostActionSchema.safeParse({ type: "charades.pause" }).success).toBe(true);
    expect(hostActionSchema.safeParse({ type: "charades.resume" }).success).toBe(true);
  });

  it("won't pause a clock that has already run out", () => {
    const env = started(60);
    play(env, T0);
    expect(() => env.act({ type: "charades.pause" }, T0 + 61_000)).toThrow(/time/i);
  });

  it("ending a paused turn clears the pause", () => {
    const env = started();
    play(env, T0);
    env.act({ type: "charades.pause" }, T0 + 1_000);
    env.act({ type: "charades.endTurn" }, T0 + 2_000);
    expect(cs(env).status).toBe("between");
    expect(cs(env).pausedMs).toBeNull();
    env.act({ type: "charades.nextTeam" }, T0 + 3_000);
    env.act({ type: "charades.go" }, T0 + 4_000);
    expect(cs(env).pausedMs).toBeNull();
    expect(cs(env).endsAt).toBe(T0 + 94_000);
  });
});
