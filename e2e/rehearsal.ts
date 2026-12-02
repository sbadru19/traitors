import { chromium, expect, test } from "@playwright/test";

import { Game, type Guest, exact } from "./game";

/**
 * One whole party on the real site, with the real settings: twenty guests, Trivia, Flip Cup, the
 * sticker, Charades, the toast, every Round Table and night, and whatever comes after round 3's
 * breakfast, then the Fire after the round 3 table. The host and TV windows open on screen so a
 * person can watch. At the end the rehearsal's game is closed and its address freed.
 */
test("rehearsal: a whole night on the real site", async ({ browser, baseURL }) => {
  test.setTimeout(45 * 60_000);
  // REHEARSAL_HEADLESS=1 runs the host and TV windows headless too, for an unattended check.
  const onScreen = await chromium.launch({ headless: !!process.env.REHEARSAL_HEADLESS });
  const game = await Game.openRehearsal(onScreen, browser, baseURL!);
  const { host, tv } = game;
  const log = (s: string) => console.log(`>>> ${s}`);
  const shieldedNow = async () => new Set(await game.badgePhones("Shield"));
  const victimsFor = async (n: number, avoid: Guest[] = []) => {
    const sh = await shieldedNow();
    return game.alive().filter((g) => g.role === "faithful" && !sh.has(g.name) && !avoid.includes(g)).slice(0, n);
  };
  const plainSightMurder = async (victim: Guest) => {
    await host.getByLabel("Who was murdered in plain sight").selectOption({ label: victim.name });
    await host.getByRole("button", { name: "Plain sight murder" }).click();
    game.out.add(victim.name);
    await expect.poll(async () => (await game.hostState()).players.filter((p: { status: string }) => p.status === "alive").length).toBe(game.alive().length);
  };
  const night = async (round: number, avoid: Guest[] = []) => {
    await expect(tv.getByRole("heading", { name: "Heads down. Phones up." })).toBeVisible();
    const victims = await victimsFor(2, avoid);
    await game.nightLockIns(victims, game.alive().find((g) => g.role === "traitor")!);
    await game.next(`Seal the night (${game.alive().length} of ${game.alive().length})`);
    await expect(tv.getByRole("heading", { name: "Good morning" })).toBeVisible();
    await game.revealMurders(victims, round);
    for (const v of victims) await expect(tv.locator("main ul li", { hasText: exact(v.name) })).toBeVisible();
    await game.next("Continue");
    log(`night ${round}: ${victims.map((v) => v.name).join(" and ")} murdered; ${game.alive().length} left`);
  };
  const markTeams = async (first: string, second: string) => {
    await host.locator('select[name="first"]').selectOption(first);
    await host.locator('select[name="second"]').selectOption(second);
    await host.getByRole("button", { name: "Mark first and second" }).click();
    await expect(tv.getByText(`Team ${first} wins the mission`)).toBeVisible();
  };
  /** The dealt teams, once the deal has landed on the server (a tap resolves before its action does). */
  const teamsNow = async () => {
    type Team = { name: string; members: { name: string }[] };
    await expect.poll(async () => ((await game.hostState()).teams as Team[]).length, { timeout: 15_000 }).toBeGreaterThan(0);
    return (await game.hostState()).teams as Team[];
  };

  try {
    await game.dealAndLook();
    log(`roles dealt: Traitors are ${game.traitors().map((t) => t.name).join(", ")}`);
    await game.startGame();

    /* ---------- Round 1: Trivia Sprint ---------- */
    await host.getByRole("button", { name: "Trivia Sprint" }).click();
    await host.getByRole("button", { name: "Start the Trivia Sprint" }).click();
    const TRIVIA = await game.triviaQuestions();
    for (let i = 0; i < TRIVIA.length; i++) {
      const q = TRIVIA[i];
      await expect(tv.getByRole("heading", { name: q.q })).toBeVisible();
      await Promise.all(
        game.guests.map(async (g, gi) => {
          await expect(g.page.getByRole("heading", { name: q.q })).toBeVisible();
          // A spread of scores: the first ten are sharp, the rest get about half right.
          const right = gi < 10 || (gi + i) % 2 === 0;
          await g.page.locator("button[aria-pressed]").nth(right ? q.correct : (q.correct + 1) % 4).click();
          await expect(g.page.getByText("Locked in", { exact: true })).toBeVisible();
        }),
      );
      const nextLabel = i + 1 < TRIVIA.length ? `Next question (${i + 2} of ${TRIVIA.length})` : "End the sprint";
      await expect(host.getByRole("button", { name: nextLabel })).toBeVisible({ timeout: 40_000 });
      await game.next(nextLabel);
    }
    await game.next("Award Shields and the Dagger");
    await expect(tv.getByText("Trivia Sprint · final scores")).toBeVisible();
    const shields1 = await game.expectBadges("Shield", 3);
    const [dagger1] = await game.expectBadges("Dagger", 1);
    log(`trivia: Shields to ${shields1.join(", ")}; Dagger to ${dagger1}`);

    /* ---------- Round 1 Round Table: a Faithful and a Traitor out ---------- */
    await game.next("Go to the Round Table");
    await game.next("Open voting");
    const f1 = game.faithful().find((g) => !shields1.includes(g.name) && g.name !== dagger1)!;
    const t1 = game.traitors().find((g) => g.name !== dagger1)!;
    await game.banishTwoByVote(f1, t1, 1);
    log(`round 1 table: ${f1.name} (Faithful) and ${t1.name} (Traitor) banished`);
    await night(1);

    /* ---------- Round 2: Flip Cup, then the sticker ---------- */
    await expect(tv.getByText(/^Round 2 · Mission$/)).toBeVisible();
    const sticker = ((await game.hostState()).sticker as { assignee: { name: string } }).assignee.name;
    log(`round 2 side mission (the sticker) goes to ${sticker}`);
    await host.getByRole("button", { name: "Flip Cup" }).click();
    await host.getByRole("button", { name: "Deal teams" }).click();
    let teams = await teamsNow();
    await markTeams(teams[0].name, teams[1].name);
    await game.expectBadges("Shield", teams[0].members.map((m) => m.name));
    await game.next("Go to the Round Table");
    const stuck = (await victimsFor(1))[0];
    await plainSightMurder(stuck);
    log(`round 2 table: ${stuck.name} murdered in plain sight`);
    await game.next("Open voting");
    const [f2, f3] = await victimsFor(2);
    await game.banishTwoByVote(f2, f3, 2);
    log(`round 2 table: ${f2.name} and ${f3.name} banished`);
    await night(2);

    /* ---------- Round 3: Charades Relay, then the toast ---------- */
    await expect(tv.getByText(/^Round 3 · Mission$/)).toBeVisible();
    const toast = ((await game.hostState()).sticker as { assignee: { name: string } }).assignee.name;
    log(`round 3 side mission (the toast) goes to ${toast}`);
    await host.getByRole("button", { name: "Charades Relay" }).click();
    await host.getByRole("button", { name: "Deal 3 teams" }).click();
    teams = await teamsNow();
    await host.getByRole("button", { name: "60 s" }).click();
    await host.getByRole("button", { name: "Start Charades" }).click();
    await expect(tv.getByText("Charades Relay · the rules")).toBeVisible();
    for (const [i, team] of teams.entries()) {
      await game.next(i === 0 ? `Begin turn (Team ${team.name})` : `Next team (Team ${team.name})`);
      await expect(tv.getByRole("heading", { name: `Ready, Team ${team.name}?` })).toBeVisible();
      await game.next(`Start the clock (Team ${team.name})`);
      await expect(tv.getByRole("timer")).toBeVisible();
      const gets = i === 0 ? 3 : i === 1 ? 2 : i === 2 ? 1 : 0;
      for (let k = 0; k < gets; k++) {
        await host.getByRole("button", { name: "Got it", exact: true }).click();
        await host.waitForTimeout(800);
      }
      await game.next(`End turn (Team ${team.name})`);
    }
    await game.next("Finish Charades");
    await expect(tv.getByRole("heading", { name: `Team ${teams[0].name} wins` })).toBeVisible();
    await game.expectBadges("Shield", teams[0].members.map((m) => m.name).filter((n) => !game.out.has(n)));
    await game.next("Go to the Round Table");
    const toasted = (await victimsFor(1))[0];
    await plainSightMurder(toasted);
    log(`round 3 table: ${toasted.name} murdered by the toast`);
    await game.next("Open voting");
    const [f4, f5] = await victimsFor(2);
    await game.banishTwoByVote(f4, f5, 3);
    log(`round 3 table: ${f4.name} and ${f5.name} banished`);

    /* ---------- After round 3's table: round 3 is the last, so the Fire of Truth opens instead of night ---------- */
    await expect(tv.getByText(/^Round 3 · Fire of Truth$/)).toBeVisible();
    log(`${game.alive().length} left after the round 3 table: the Fire of Truth is lit`);

    /* ---------- The Fire of Truth: everyone votes to end ---------- */
    await expect(tv.getByText(/Fire of Truth/).first()).toBeVisible();
    const alive = game.alive();
    await Promise.all(
      alive.map(async (g) => {
        await g.page.getByRole("button", { name: "End the game" }).click();
        await expect(g.page.getByText("Locked in", { exact: true })).toBeVisible();
      }),
    );
    await game.next(`Read the verdict (${alive.length} of ${alive.length})`);
    const winner = alive.some((g) => g.role === "traitor") ? "The Traitors win" : "The Faithful win";
    await expect(tv.getByRole("heading", { name: winner })).toBeVisible();
    log(`game over: ${winner}. Standing: ${alive.map((g) => `${g.name} (${g.role})`).join(", ")}`);
    await host.waitForTimeout(8000);

    /* ---------- Leave nothing behind ---------- */
    await game.closeGame();
    log("closed: the rehearsal game and its address are gone");
  } finally {
    await game.close();
    await onScreen.close();
  }
});
