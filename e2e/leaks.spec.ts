import { expect, test } from "@playwright/test";
import { Game, markup, notesSkeleton, writeNote } from "./game";

test("no screen learns what it shouldn't", async ({ browser, baseURL }) => {
  const game = await Game.open(browser, baseURL!, { banishments: 1 });
  const { host, tv } = game;
  try {
    // Controls: the same markup reads do find codes and the script where they belong, on the host.
    const hostMarkup = await markup(host);
    expect(hostMarkup.html).toContain(game.guests[0].code);
    expect(hostMarkup.html.toLowerCase()).toContain("script");
    await game.expectTvClean();

    // The TV has no host session: the host screen shows it the PIN form, and a wrong PIN is refused.
    const tvHost = await game.tvCtx.newPage();
    await tvHost.goto(`/${game.slug}/host`);
    await expect(tvHost.getByRole("heading", { name: "Host", exact: true })).toBeVisible();
    await expect(tvHost.getByLabel("Host PIN")).toBeVisible();
    await tvHost.getByLabel("Host PIN").fill(game.pin === "000000" ? "111111" : "000000");
    await tvHost.getByRole("button", { name: "Open the host screen" }).click();
    await expect(tvHost.getByText(/doesn't open this game/)).toBeVisible();
    await expect(tvHost.getByText("Safety")).toHaveCount(0);
    await tvHost.close();

    /* ---------- Role reveal ---------- */
    await game.dealAndLook();
    await game.expectFaithfulPhonesClean();
    await game.expectTvClean();
    // While a Faithful holds the seal, the word appears only inside the seal's own card.
    const f = game.faithful()[0];
    await f.page.getByRole("button", { name: "Hold to see your role" }).hover();
    await f.page.mouse.down();
    await expect(f.page.locator('[role="status"][aria-live="assertive"]')).toContainText("Faithful");
    await game.expectFaithfulPhonesClean();
    await f.page.mouse.up();
    await game.startGame();

    /* ---------- Voting, with a Dagger in play ---------- */
    const [faithfulA, faithfulB, target, daggerHolder] = game.faithful();
    const traitor = game.traitors()[0];
    await host.locator('select[name="token-kind"]').selectOption("dagger");
    await host.locator('select[name="token-player"]').selectOption({ label: daggerHolder.name });
    await host.getByRole("button", { name: "Give", exact: true }).click();
    await expect(daggerHolder.page.getByText("Dagger", { exact: true })).toBeVisible();
    for (const g of game.guests.filter((x) => x !== daggerHolder)) await expect(g.page.getByText("Dagger", { exact: true })).toHaveCount(0);

    await game.next("Go to the Round Table");
    await game.next("Open voting");
    await Promise.all(game.guests.map((g) => expect(g.page.getByRole("heading", { name: "Cast your vote" })).toBeVisible()));
    await game.expectFaithfulPhonesClean();
    await game.expectTvClean();

    // The Notes panel looks the same on a Faithful's phone and a Traitor's, empty and with one line.
    expect(await notesSkeleton(faithfulA.page)).not.toBeNull();
    expect(await notesSkeleton(faithfulA.page)).toBe(await notesSkeleton(traitor.page));
    await writeNote(faithfulA, "Watch the quiet ones");
    await writeNote(traitor, "Pin it on the loud ones");
    expect(await notesSkeleton(faithfulA.page)).toBe(await notesSkeleton(traitor.page));
    await expect(faithfulB.page.locator('section[aria-label="Notes"]')).not.toContainText("Pin it on");
    await expect(tv.locator("body")).not.toContainText("Pin it on");

    const voters = game.alive().filter((g) => g !== target);
    await game.castVotes(voters.map((v) => [v, target]));
    await game.expectFaithfulPhonesClean();
    await game.expectTvClean();
    await game.closeVoting(19, 20);
    await game.expectTvClean();
    await game.revealAll(19);
    // Revealed, the Dagger is public: its vote counts twice.
    await expect(tv.getByText("x2, Dagger")).toHaveCount(1);
    await expect(tv.locator("li", { hasText: "x2, Dagger" })).toContainText(daggerHolder.name);
    await game.banishAndReveal(target, 1);

    /* ---------- Night ---------- */
    await expect(tv.getByRole("heading", { name: "Heads down. Phones up." })).toBeVisible();
    await Promise.all(game.alive().map((g) => expect(g.page.getByRole("group", { name: "Players" })).toBeVisible()));
    await game.expectFaithfulPhonesClean();
    await game.expectTvClean();
    const victims = game.alive().filter((g) => g.role === "faithful" && g !== faithfulA).slice(0, 2);
    await game.nightLockIns(victims, traitor);
    // Control: a Traitor's night screen does say it, so the Faithful check would catch a leak.
    expect((await markup(traitor.page, '[role="status"][aria-live="assertive"]')).html).toContain("Traitor");
    await game.expectFaithfulPhonesClean();
    await game.expectTvClean();
    await game.next("Seal the night (19 of 19)");

    /* ---------- Breakfast, before the reveal ---------- */
    await expect(tv.getByRole("heading", { name: "Good morning" })).toBeVisible();
    await expect(host.locator('section[aria-live="polite"]')).toContainText("Then reveal the first murder.");
    await Promise.all(game.alive().map((g) => expect(g.page.getByRole("heading", { name: "Breakfast" })).toBeVisible()));
    await game.expectFaithfulPhonesClean();
    await game.expectTvClean();
    for (const v of victims) await expect(game.tvMain()).not.toContainText(v.name);
    // One murder per tap: the second victim's name stays off the TV until its own tap.
    await game.revealMurders(victims, 1);
    await game.expectTvClean();
  } finally {
    await game.close();
  }
});
