import { expect, test } from "@playwright/test";
import { Game, NAMES, exact } from "./game";

test("the Fire of Truth opens after the last round, ends the game, then a rematch keeps everyone signed in", async ({ browser, baseURL }) => {
  // Two rounds: the Fire of Truth opens after the round 2 Round Table, whoever is left.
  const game = await Game.open(browser, baseURL!, { rounds: 2 });
  const { host, tv } = game;
  try {
    const codesBefore = await game.readCodes();
    await game.dealAndLook();
    await game.startGame();

    // Round 1: straight to the table, two Faithful banished by one vote, two Faithful murdered.
    await game.next("Go to the Round Table");
    await game.next("Open voting");
    const [a, b] = game.faithful();
    await game.banishTwoByVote(a, b, 1);
    await expect(tv.getByRole("heading", { name: "Heads down. Phones up." })).toBeVisible();
    const victims = game.alive().filter((g) => g.role === "faithful").slice(0, 2);
    await game.nightLockIns(victims, game.traitors()[0]);
    await game.next("Seal the night (18 of 18)");
    await game.revealMurders(victims, 1);
    for (const v of victims) await expect(tv.locator("main ul li", { hasText: exact(v.name) })).toBeVisible();
    await game.next("Continue");

    // Round 2: two more Faithful out leaves 14, more than the 6 that would light it early. The round does.
    await expect(tv.getByText(/^Round 2 · Mission$/)).toBeVisible();
    await game.next("Go to the Round Table");
    await game.next("Open voting");
    const [c, d] = game.alive().filter((g) => g.role === "faithful");
    await game.banishTwoByVote(c, d, 2);
    expect(game.alive()).toHaveLength(14);
    await game.openPanel("Game settings");
    await expect(host.locator("dl")).toContainText("Rounds before the Fire of Truth2");

    /* ---------- Fire of Truth ---------- */
    await expect(tv.getByText(/^Round 2 · Fire of Truth$/)).toBeVisible();
    await Promise.all(
      game.alive().map(async (g) => {
        await g.page.getByRole("button", { name: "End the game" }).click();
        await expect(g.page.getByText("Locked in", { exact: true })).toBeVisible();
      }),
    );
    await expect(tv.getByText(/^\d+ of \d+ have voted$/)).toHaveText("14 of 14 have voted");
    await game.next("Read the verdict (14 of 14)");

    // Traitors survived, so ending the game hands them the win. The TV unmasks everyone, side by side.
    await expect(tv.getByRole("heading", { name: "The Traitors win" })).toBeVisible();
    const cards = tv.locator("main ul > li", { has: tv.getByText(/^(Traitor|Faithful)$/) });
    await expect(cards).toHaveCount(NAMES.length);
    const unmasked = await cards.evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll("span")].map((s) => s.textContent)));
    expect(Object.fromEntries(unmasked.map(([n, r]) => [n, r]))).toEqual(
      Object.fromEntries(game.guests.map((g) => [g.name, g.role === "traitor" ? "Traitor" : "Faithful"])),
    );
    // The winners' group comes first; inside each group the survivors lead, framed, then the fallen with their round.
    const groups = tv.locator("main section[aria-label]");
    await expect(groups.first()).toHaveAttribute("aria-label", "Traitors");
    const faithfulRows = (await groups.nth(1).locator("li").evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll("span")].map((s) => s.textContent)))) as string[][];
    const standing = faithfulRows.filter((r) => r[2] === "Still standing").length;
    expect(standing).toBe(game.alive().filter((g) => g.role === "faithful").length);
    expect(faithfulRows.slice(0, standing).every((r) => r[2] === "Still standing")).toBe(true);
    expect(faithfulRows.find((r) => r[0] === c.name)![2]).toBe("Banished · round 2");
    expect(faithfulRows.find((r) => r[0] === victims[0].name)![2]).toBe("Murdered · round 1");
    await Promise.all(game.guests.map((g) => expect(g.page.getByRole("heading", { name: "The Traitors win." })).toBeVisible()));

    /* ---------- Rematch ---------- */
    await game.openPanel("Safety");
    await host.getByRole("button", { name: "Start a second game" }).click();
    await host.getByRole("button", { name: "Yes, start the second game" }).click();
    await Promise.all(
      game.guests.map(async (g) => {
        await expect(g.page.getByRole("heading", { name: "You're in" })).toBeVisible();
        await expect(g.page).toHaveURL(/\/play$/);
      }),
    );
    await expect(tv.getByText(/^\d+ of \d+ in$/)).toHaveText(`${NAMES.length} of ${NAMES.length} in`);
    expect(await game.readCodes()).toEqual(codesBefore);
  } finally {
    await game.close();
  }
});
