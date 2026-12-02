import { expect, test } from "@playwright/test";
import { genericEulogy, genericSendoff } from "../lib/script";

import { Game, NAMES, type Guest, exact } from "./game";

/** A question closes itself 15 s after it opens, plus a 1.5 s grace; the next poll shows the results. */
const QUESTION_CLOSES_MS = 30_000;

test("a full first night, then Flip Cup with an undo", async ({ browser, baseURL }) => {
  const game = await Game.open(browser, baseURL!);
  const { host, tv } = game;
  try {
    await game.dealAndLook();
    await game.startGame();

    /* ---------- Round 1 mission: Trivia Sprint, every question closing on its own ---------- */
    const guests = game.guests;
    const right = guests.slice(0, 10);
    const late = guests[19];
    const answersRight = (g: Guest, i: number) => right.includes(g) || (g === late && i > 0);
    await host.getByRole("button", { name: "Trivia Sprint" }).click();
    await host.getByRole("button", { name: "Start the Trivia Sprint" }).click();

    const TRIVIA = await game.triviaQuestions();
    for (let i = 0; i < TRIVIA.length; i++) {
      const q = TRIVIA[i];
      await expect(tv.getByRole("heading", { name: q.q })).toBeVisible();
      await Promise.all(guests.map((g) => expect(g.page.getByRole("heading", { name: q.q })).toBeVisible()));
      // The host has nothing to close: the bar says the question closes on its own.
      await expect(host.getByText(new RegExp(`^Question ${i + 1} closes on its own`))).toBeVisible();
      await expect(host.getByRole("button", { name: /^Close question/ })).toHaveCount(0);
      await Promise.all(
        guests.map(async (g) => {
          // The late guest sits the first question out.
          if (i === 0 && g === late) return;
          const choice = answersRight(g, i) ? q.correct : (q.correct + 1) % 4;
          await g.page.locator("button[aria-pressed]").nth(choice).click();
          await expect(g.page.getByText("Locked in", { exact: true })).toBeVisible();
        }),
      );
      const nextLabel = i + 1 < TRIVIA.length ? `Next question (${i + 2} of ${TRIVIA.length})` : "End the sprint";
      await expect(host.getByRole("button", { name: nextLabel })).toBeVisible({ timeout: QUESTION_CLOSES_MS });

      if (i === 0) {
        await expect(late.page.getByText(/^No answer this time\. Your score: 0$/)).toBeVisible();
        await expect(guests[0].page.getByText(/^Correct! Your score:/)).toBeVisible();
        await expect(guests[10].page.getByText(/^Not this one\. Your score: 0$/)).toBeVisible();
      }
      // Results: the TV marks the right answer and shows the top five.
      await expect(tv.locator("main ol").last().locator("li")).toHaveCount(5);
      await game.next(nextLabel);
    }

    await game.next("Award Shields and the Dagger");
    await expect(tv.getByText("Trivia Sprint · final scores")).toBeVisible();
    await expect(tv.locator("header")).not.toContainText("$");
    // The final board: every alive player who played, all twenty, in columns on one screen.
    const board = (await game.hostState()).trivia.scoreboard as { name: string; score: number }[];
    expect(board).toHaveLength(20);
    const tvRows = await tv.locator("main ol > li").evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll("span")].map((s) => s.textContent)));
    expect(tvRows).toEqual(board.map((r, i) => [String(i + 1), r.name, r.score.toLocaleString("en-US")]));
    const lastRow = await tv.locator("main ol > li").last().boundingBox();
    expect(lastRow!.y + lastRow!.height).toBeLessThanOrEqual(1080);
    for (const g of guests.slice(10, 19)) expect(board.find((r) => r.name === g.name)!.score).toBe(0);

    // Shields to the top three; the Dagger to one of fourth to tenth. Only their phones say so.
    const shielded = await game.expectBadges("Shield", 3);
    for (const name of shielded) expect(board.find((r) => r.name === name)!.score).toBeGreaterThanOrEqual(board[2].score);
    const [daggerName] = await game.expectBadges("Dagger", 1);
    const daggerScore = board.find((r) => r.name === daggerName)!.score;
    expect(daggerScore).toBeGreaterThan(0);
    expect(daggerScore).toBeLessThanOrEqual(board[3].score);
    expect(shielded).not.toContain(daggerName);
    await expect(game.guest(shielded[0]).page.getByText(/^You hold a Shield\./)).toBeVisible();
    await expect(game.guest(daggerName).page.getByText(/^You hold the Dagger\./)).toBeVisible();
    await expect(tv.locator("body")).not.toContainText("Shield");
    const dagger = game.guest(daggerName);

    /* ---------- Round Table: one vote, a clear first, a tie for the second seat ---------- */
    await game.next("Go to the Round Table");
    await expect(tv.locator('ol[aria-label="Players"] > li')).toHaveCount(20);
    await game.next("Open voting");
    await expect(tv.getByText("2 will be banished")).toBeVisible();

    const plain = (g: Guest) => !shielded.includes(g.name) && g !== dagger;
    const faithful = game.faithful().filter(plain);
    const first = faithful[0];
    const b = game.traitors().filter(plain)[0];
    const c = faithful[1];
    // first 10, b 4, c 4: first is out, then b and c re-vote for the last seat. The Dagger holder votes for first.
    const others = guests.filter((g) => g !== first && g !== b && g !== c);
    const voters = [dagger, ...others.filter((g) => g !== dagger)];
    const pairs: [Guest, Guest][] = [
      ...voters.slice(0, 7).map((g) => [g, first] as [Guest, Guest]),
      ...voters.slice(7, 11).map((g) => [g, b] as [Guest, Guest]),
      ...voters.slice(11, 15).map((g) => [g, c] as [Guest, Guest]),
      [b, first],
      [c, first],
    ];
    await game.castVotes(pairs);
    await game.closeVoting(17, 20);
    await game.revealAll(17);

    // The slates turn one by one, and the tally builds with them rather than all at once.
    const delays = await tv.locator("main ol li > div[style]").evaluateAll((els) => els.map((e) => parseInt((e as HTMLElement).style.transitionDelay)));
    expect(delays).toEqual(Array.from({ length: 17 }, (_, i) => i * 600));
    const tallySum = () => tv.locator('ol[aria-label="Tally"] li > span:last-child').allTextContents().then((t) => t.reduce((a, n) => a + Number(n), 0));
    expect(await tallySum()).toBeLessThan(18);
    await expect.poll(tallySum, { timeout: 20_000 }).toBe(18);
    await expect(tv.locator("li", { hasText: "x2, Dagger" })).toContainText(dagger.name);

    await game.next("Banish");
    await expect(tv.getByRole("heading", { name: first.name, exact: true })).toBeVisible();
    // The host reads the send-off before the allegiance is shown anywhere, and sees what follows.
    const script = host.locator('section[aria-live="polite"]');
    await expect(script).toContainText("Read before you reveal");
    await expect(script).toContainText(genericSendoff(first.name));
    await expect(script).toContainText("Then tap Reveal allegiance.");
    await expect(host.getByText(/tied for one seat: a re-vote follows\.$/)).toBeVisible();
    await expect(game.tvMain()).not.toContainText(/\bFaithful\b|\bTraitor\b/);
    await game.next("Reveal allegiance");
    await expect(game.tvMain().getByText("Faithful", { exact: true })).toBeVisible();
    game.out.add(first.name);
    await expect(first.page.getByRole("heading", { name: "You were banished in round 1." })).toBeVisible();
    await expect(first.page.getByRole("group", { name: "Suspected Traitors" })).toBeVisible();

    /* ---------- The tie for the last seat: a re-vote, then a Traitor ---------- */
    await game.next("Continue");
    await expect(tv.getByText("Re-vote")).toBeVisible();
    await expect(tv.getByText(`Choose between ${b.name} and ${c.name}`).or(tv.getByText(`Choose between ${c.name} and ${b.name}`))).toBeVisible();
    await Promise.all([b, c].map((g) => expect(g.page.getByRole("heading", { name: "You're in the tie" })).toBeVisible()));
    const rest = game.alive().filter((g) => g !== b && g !== c);
    await game.castVotes(rest.map((g) => [g, b]), "Break the tie", 2);
    await game.closeVoting(17, 17);
    await game.revealAll(17);
    await game.banishAndReveal(b, 1);
    for (const g of game.alive()) await expect(g.page.getByText(/second banishment/i)).toHaveCount(0);

    /* ---------- Night ---------- */
    await expect(tv.getByRole("heading", { name: "Heads down. Phones up." })).toBeVisible();
    const victims = game.alive().filter((g) => g.role === "faithful" && !shielded.includes(g.name) && g !== c).slice(0, 2);
    await game.nightLockIns(victims, game.traitors().find((t) => t !== b)!);
    await game.next("Seal the night (18 of 18)");

    /* ---------- Breakfast, one murder at a time, and the sticker mission ---------- */
    await expect(tv.getByRole("heading", { name: "Good morning" })).toBeVisible();
    // Before the first reveal the host reads the opener alone: no eulogy until its name is up.
    await expect(script).toContainText("Read aloud");
    await expect(script).toContainText("Then reveal the first murder.");
    for (const v of victims) await expect(script).not.toContainText(genericEulogy(v.name));
    for (const v of victims) {
      await expect(v.page.getByRole("heading", { name: "Breakfast" })).toBeVisible();
      await expect(v.page.getByRole("heading", { name: /You were murdered/ })).toHaveCount(0);
      await expect(v.page.locator('section[aria-label="Notes"]')).toBeVisible();
      await expect(game.tvMain()).not.toContainText(v.name);
    }
    // The host sees the Traitor's sticker card, word for word, and who has it, from this breakfast on.
    await expect(host.getByRole("heading", { name: "Murder in Plain Sight (the Traitors see this)" })).toBeVisible();
    const sideHolder = ((await game.hostState()).sticker as { assignee: { name: string } }).assignee.name;
    expect(game.guest(sideHolder).role).toBe("traitor");
    await expect(host.getByText(`The sticker · ${sideHolder} has it`)).toBeVisible();
    // Its Traitor gets the task; every other alive Traitor gets the read-only card; Faithful phones get nothing.
    for (const g of game.alive()) {
      const side = g.page.getByText("Side mission · Traitors only");
      if (g.role === "faithful") await expect(side).toHaveCount(0);
      else await expect(side).toBeVisible();
      const readOnly = g.page.getByText(`This is ${sideHolder}'s alone.`);
      await expect(readOnly).toHaveCount(g.role === "traitor" && g.name !== sideHolder ? 1 : 0);
    }
    await expect(game.tvMain()).not.toContainText("has it");
    await expect(host.getByText(`${sideHolder} has it from now. Nobody else knows. Say nothing until the Round Table.`)).toBeVisible();
    await game.next("Reveal the first murder on the TV");
    await expect(tv.getByText("Murdered in the night")).toBeVisible();
    await expect(tv.locator("main ul li")).toHaveCount(1);
    const hs = await game.hostState();
    const firstId = (hs.breakfast as { result: { murdered: string[] } }).result.murdered[0];
    const firstName = (hs.players as { id: string; name: string }[]).find((p) => p.id === firstId)!.name;
    const v1 = victims.find((v) => v.name === firstName)!;
    const v2 = victims.find((v) => v !== v1)!;
    // Victim 1's name is up; the host reads that eulogy alone, and victim 2 is on no screen yet.
    await expect(tv.locator("main ul li", { hasText: v1.name })).toBeVisible();
    await expect(script).toContainText(genericEulogy(v1.name));
    await expect(script).not.toContainText(genericEulogy(v2.name));
    await expect(script).toContainText("Then reveal the second murder.");
    await expect(game.tvMain()).not.toContainText(v2.name);
    game.out.add(v1.name);
    await expect(v1.page.getByRole("heading", { name: "You were murdered in round 1." })).toBeVisible();
    await expect(v2.page.getByRole("heading", { name: "Breakfast" })).toBeVisible();
    await expect(v2.page.getByRole("heading", { name: /You were murdered/ })).toHaveCount(0);
    // No phone marks victim 2 out yet: the ghost roster lists them as still in the house.
    for (const g of game.guests) await expect(g.page.locator("li", { hasText: v2.name }).filter({ hasText: /murdered/ })).toHaveCount(0);
    await expect(script).not.toContainText(/sticker/i);
    await expect(game.tvMain()).not.toContainText(/sticker/i);

    await game.next("Reveal the second murder on the TV");
    await expect(tv.locator("main ul li")).toHaveCount(2);
    for (const v of victims) await expect(tv.locator("main ul li", { hasText: exact(v.name) })).toBeVisible();
    await expect(script).toContainText(genericEulogy(v2.name));
    await expect(script).not.toContainText(genericEulogy(v1.name));
    await expect(script).not.toContainText("Then reveal");
    game.out.add(v2.name);
    await expect(v2.page.getByRole("heading", { name: "You were murdered in round 1." })).toBeVisible();
    // The room hears nothing about the side mission until the Round Table.
    await expect(script).not.toContainText(/sticker/i);
    await expect(game.tvMain()).not.toContainText(/sticker/i);
    await game.next("Continue");

    /* ---------- Round 2 mission: Flip Cup, four teams, a result, an undo, the result again ---------- */
    await expect(tv.getByText(/^Round 2 · Mission$/)).toBeVisible();
    await expect(host.getByText(/^.+ is on it now\. Say nothing\.$/)).toBeVisible();
    await expect(host.getByRole("button", { name: /Close question|Under target/ })).toHaveCount(0);
    await host.getByRole("button", { name: "Flip Cup" }).click();
    await expect(host.locator('input[name="team-count"]')).toHaveValue("4");
    await host.getByRole("button", { name: "Deal teams" }).click();
    await expect(tv.getByText(/^Team (Oak|Ash|Elm|Yew)$/)).toHaveCount(4);
    const teams = (await game.hostState()).teams as { name: string; members: { name: string }[] }[];
    expect(teams.map((t) => t.members.length)).toEqual([4, 4, 4, 4]);
    const members = (name: string) => teams.find((t) => t.name === name)!.members.map((m) => m.name);
    await Promise.all(
      game.alive().map((g) => expect(g.page.getByRole("heading", { name: `Team ${teams.find((t) => members(t.name).includes(g.name))!.name}` })).toBeVisible()),
    );

    await game.expectBadges("Shield", 0);
    const mark = host.getByRole("button", { name: "Mark first and second" });
    await host.locator('select[name="first"]').selectOption("Oak");
    await host.locator('select[name="second"]').selectOption("Ash");
    await mark.click();
    await expect(tv.getByText("Team Oak wins the mission")).toBeVisible();
    await expect(tv.getByText("Team Ash comes second")).toBeVisible();
    await game.expectBadges("Shield", members("Oak"));
    let [daggerHolder] = await game.expectBadges("Dagger", 1);
    expect(members("Ash")).toContain(daggerHolder);

    await host.getByRole("button", { name: /^Undo: Mark first and second$/ }).click();
    await host.getByRole("button", { name: /^Tap again to confirm/ }).click();
    await game.expectBadges("Shield", 0);
    await game.expectBadges("Dagger", 0);
    await expect(tv.getByText("Team Oak wins the mission")).toHaveCount(0);

    await mark.click();
    await game.expectBadges("Shield", members("Oak"));
    [daggerHolder] = await game.expectBadges("Dagger", 1);
    expect(members("Ash")).toContain(daggerHolder);
    await game.expectTvClean({ dagger: true });
    await expect(tv.locator("body")).not.toContainText("$");
  } finally {
    await game.close();
  }
});
