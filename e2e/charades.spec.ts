import { expect, test, type Response } from "@playwright/test";
import { CHARADES_RULES } from "../lib/charades";
import { Game, markup } from "./game";

/**
 * One Charades Relay for three teams through the real host and TV pages. The TV shows each title;
 * no phone ever receives one, in its DOM or in any response from the server.
 */
test("a Charades Relay: three turns, a winner, Shields and the Dagger, and no title on a phone", async ({ browser, baseURL }) => {
  const game = await Game.open(browser, baseURL!);
  const { host, tv } = game;
  // Every body the server sends to any phone, from the moment the relay starts.
  const bodies = new Map<string, string[]>();
  const listen = (name: string) => async (r: Response) => {
    if (new URL(r.url()).pathname !== "/api/me") return;
    const text = await r.text().catch(() => "");
    bodies.get(name)!.push(text);
  };
  try {
    await game.dealAndLook();
    await game.startGame();

    await host.getByRole("button", { name: "Charades Relay" }).click();
    await host.getByRole("button", { name: "Deal 3 teams" }).click();
    await expect(tv.getByText(/^Team (Tower|Dungeon|Chapel)$/)).toHaveCount(3);
    const teams = (await game.hostState()).teams as { name: string; members: { id: string; name: string }[] }[];
    // Charades teams are castle rooms.
    expect(teams.map((t) => t.name)).toEqual(["Tower", "Dungeon", "Chapel"]);
    const teamOf = (name: string) => teams.find((t) => t.members.some((m) => m.name === name))!.name;

    // The turn length is the host's pick; 60 s, so the rules on the TV say so.
    await host.getByRole("button", { name: "60 s" }).click();
    await host.getByRole("button", { name: "Start Charades" }).click();

    /* ---------- Rules ---------- */
    await expect(tv.getByText("Charades Relay · the rules")).toBeVisible();
    await expect(tv.locator("main ol > li")).toHaveCount(CHARADES_RULES.length);
    await expect(tv.locator("main ol > li").last()).toHaveText(/^60 seconds per team\./);
    const script = host.locator('section[aria-live="polite"]');
    await expect(script).toContainText(CHARADES_RULES[0]);
    await expect(script).toContainText("Then tap Begin turn.");
    await Promise.all(
      game.guests.map(async (g) => {
        await expect(g.page.getByRole("heading", { name: "Charades", exact: true })).toBeVisible();
        await expect(g.page.getByText("Eyes on the TV. If you're the guesser, turn around and don't look.")).toBeVisible();
        await expect(g.page.getByRole("heading", { name: `Team ${teamOf(g.name)}` })).toBeVisible();
      }),
    );
    // What each phone already says before any title is drawn, so a title that happens to be
    // ordinary text on the page (a guest's name, say) isn't mistaken for a leak.
    const baseline = new Map<string, string>();
    for (const g of game.guests) {
      baseline.set(g.name, (await markup(g.page)).text);
      bodies.set(g.name, []);
      g.page.on("response", listen(g.name));
    }

    /* ---------- Three turns ---------- */
    const seen: string[] = [];
    const tvTitle = () => tv.getByRole("heading", { level: 1 });
    const echo = host.getByText(/^On the TV:/);
    /** Waits for the TV to show a title other than the last one, checks the host echoes it, records it. */
    async function nextTitle() {
      const before = seen.at(-1);
      await expect.poll(async () => (await tvTitle().textContent()) ?? "").not.toBe(before ?? "");
      const title = ((await tvTitle().textContent()) ?? "").trim();
      expect(seen, "a title came round twice").not.toContain(title);
      await expect(echo).toHaveText(`On the TV: ${title}`);
      seen.push(title);
      return title;
    }
    const plan: { team: string; calls: ("Got it" | "Pass")[] }[] = [
      { team: "Tower", calls: ["Got it", "Pass", "Got it", "Got it"] },
      { team: "Dungeon", calls: ["Got it"] },
      { team: "Chapel", calls: ["Pass", "Got it", "Got it"] },
    ];
    for (const [i, turn] of plan.entries()) {
      await game.next(i === 0 ? `Begin turn (Team ${turn.team})` : `Next team (Team ${turn.team})`);
      // The ready screen: the team gets in position, with no title drawn and no clock running.
      await expect(tv.getByRole("heading", { name: `Ready, Team ${turn.team}?` })).toBeVisible();
      await expect(tv.getByText("Pick your guesser. Guesser: back to the TV. Everyone else: face the TV.")).toBeVisible();
      await expect(tv.getByText("60 seconds", { exact: true })).toBeVisible();
      await expect(tv.getByRole("timer")).toHaveCount(0);
      await expect(script).toContainText(`Team ${turn.team}, get in position.`);
      if (i === 0) {
        await Promise.all(
          game.guests.map(async (g) => {
            const up = g.page.getByText("You're up. Pick your guesser.");
            if (teamOf(g.name) === turn.team) await expect(up).toBeVisible();
            else {
              await expect(g.page.getByText("Eyes on the TV. If you're the guesser, turn around and don't look.")).toBeVisible();
              await expect(up).toHaveCount(0);
            }
          }),
        );
      }
      await game.next(`Start the clock (Team ${turn.team})`);
      await expect(tv.getByText(`Team ${turn.team}`, { exact: true }).first()).toBeVisible();
      await expect(tv.getByRole("timer")).toBeVisible();
      await nextTitle();
      for (const [k, call] of turn.calls.entries()) {
        // One pause on the first turn: the clock holds, "Paused" shows, the title stays, and Got it still counts.
        if (i === 0 && k === 0) {
          await host.getByRole("button", { name: "Pause", exact: true }).click();
          await expect(tv.getByText("Paused", { exact: true })).toBeVisible();
          const held = (await tv.getByRole("timer").textContent()) ?? "";
          await tv.waitForTimeout(2_000);
          await expect(tv.getByRole("timer")).toHaveText(held);
          await expect(tvTitle()).toHaveText(seen.at(-1)!);
        }
        await host.getByRole("button", { name: call, exact: true }).click();
        await nextTitle();
        if (i === 0 && k === 0) {
          await host.getByRole("button", { name: "Resume", exact: true }).click();
          await expect(tv.getByText("Paused", { exact: true })).toHaveCount(0);
        }
      }
      await game.next(`End turn (Team ${turn.team})`);
      const after = plan[i + 1];
      await expect(tv.getByRole("heading", { name: after ? `Next: Team ${after.team}` : "Every team has played" })).toBeVisible();
    }
    expect(seen.length).toBe(11);

    /* ---------- Finish: Tower wins with 3, Chapel second with 2. Shields for Tower, the Dagger in Chapel ---------- */
    await game.next("Finish Charades");
    await expect(tv.getByRole("heading", { name: "Team Tower wins" })).toBeVisible();
    await expect(tv.locator("body")).not.toContainText("$");
    const members = (name: string) => teams.find((t) => t.name === name)!.members.map((m) => m.name);
    await game.expectBadges("Shield", members("Tower"));
    const [dagger] = await game.expectBadges("Dagger", 1);
    expect(teamOf(dagger)).toBe("Chapel");
    await expect(host.getByText(/^Team Tower wins Charades, Team Chapel comes second\./)).toBeVisible();
    await game.expectTvClean({ dagger: true });

    /* ---------- No phone ever had a title ---------- */
    for (const g of game.guests) {
      const { html } = await markup(g.page);
      const base = baseline.get(g.name)!;
      const got = bodies.get(g.name)!;
      expect(got.length, `${g.name}'s phone heard nothing during the relay`).toBeGreaterThan(0);
      for (const title of seen) {
        if (base.includes(title)) continue;
        expect(html, `${g.name}'s phone shows "${title}"`).not.toContain(title);
        for (const body of got) expect(body, `${g.name}'s phone was sent "${title}"`).not.toContain(title);
      }
    }

    await game.next("Go to the Round Table");
    await expect(tv.locator('ol[aria-label="Players"] > li')).toHaveCount(20);
  } finally {
    await game.close();
  }
});
