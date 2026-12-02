import { expect, test } from "@playwright/test";
import { Game, hold, exact } from "./game";

test("a closed tab, a guest signed out and removed, and a replaced code", async ({ browser, baseURL }) => {
  const game = await Game.open(browser, baseURL!, { banishments: 1 });
  const { host } = game;
  try {
    await game.dealAndLook();
    await game.startGame();
    await game.next("Go to the Round Table");
    await game.next("Open voting");
    const [target, guest] = game.faithful();
    await game.banishByVote(target, 1);
    await expect(game.tv.getByRole("heading", { name: "Heads down. Phones up." })).toBeVisible();

    /* ---------- Mid-night: close the tab, open the link again ---------- */
    const suspect = game.traitors()[0];
    const grid = () => guest.page.getByRole("group", { name: "Players" });
    await expect(grid()).toBeVisible();
    await grid().getByRole("button", { name: suspect.name, exact: true }).click();
    await hold(guest.page, guest.page.getByRole("button", { name: /Lock in/ }));
    await expect(guest.page.getByText("Locked in", { exact: true })).toBeVisible();

    await guest.page.close();
    guest.page = await guest.ctx.newPage();
    await guest.page.goto(guest.link);
    await expect(guest.page).toHaveURL(/\/play$/);
    await expect(guest.page.getByRole("heading", { name: "Who do you suspect?" })).toBeVisible();
    await expect(guest.page.getByText("Locked in", { exact: true })).toBeVisible();
    await expect(grid().getByRole("button", { name: suspect.name, exact: true })).toHaveAttribute("aria-pressed", "true");

    /* ---------- Log out from the phone, then sign back in with the link: still in, pick kept ---------- */
    await guest.page.getByRole("button", { name: "Log out" }).click();
    await guest.page.getByRole("button", { name: "Stay" }).click();
    await expect(guest.page.getByRole("button", { name: "Log out" })).toBeVisible();
    await guest.page.getByRole("button", { name: "Log out" }).click();
    await guest.page.getByRole("button", { name: "Yes, log out" }).click();
    await expect(guest.page).toHaveURL(/\/$/);
    await expect(guest.page.getByText("You've been signed out of this game.")).toHaveCount(0);
    await guest.page.goto(guest.link);
    await expect(guest.page).toHaveURL(/\/play$/);
    await expect(guest.page.getByText("Locked in", { exact: true })).toBeVisible();
    await expect(grid().getByRole("button", { name: suspect.name, exact: true })).toHaveAttribute("aria-pressed", "true");
    expect((await game.hostState()).players.find((p: { name: string }) => p.name === guest.name).status).toBe("alive");
    await expect(host.getByText(/^\d+ of \d+ locked in$/)).toHaveText("1 of 19 locked in");

    /* ---------- The host signs the guest out and removes them, for good ---------- */
    await game.openPanel("Safety");
    await host.getByLabel("Guest to sign out").selectOption({ label: guest.name });
    await host.getByRole("button", { name: "Sign out and remove", exact: true }).click();
    await expect(guest.page).toHaveURL(/\/$/);
    await expect(guest.page.getByText("You've been signed out of this game.")).toBeVisible();
    game.out.add(guest.name);
    // Gone from every count and roster: the night now waits on 18, and nobody has locked in.
    await expect(host.getByText(/^\d+ of \d+ locked in$/)).toHaveText("0 of 18 locked in");
    await expect(game.tv.getByText(/^\d+ of \d+ locked in$/)).toHaveText("0 of 18 locked in");
    await expect(host.getByLabel("Guest to sign out").locator("option", { hasText: exact(guest.name) })).toHaveCount(0);
    // Their link no longer signs them in.
    await guest.page.goto(guest.link);
    await expect(guest.page).toHaveURL(/\/$/);
    await expect(guest.page.getByText("You've been signed out of this game.")).toBeVisible();

    /* ---------- A new code for someone else: the old link stops working, the new one works ---------- */
    const other = game.faithful().filter((g) => g !== target && g !== guest)[0];
    await game.openPanel(/^Guest codes/);
    const row = host.locator("li", { has: host.locator("strong", { hasText: new RegExp(`^${other.name}$`) }) }).filter({ hasText: "Your Traitors code is" });
    await row.getByRole("button", { name: "New code" }).click();
    await row.getByRole("button", { name: "New code" }).click();
    await expect(row).not.toContainText(other.code);
    const fresh = (await game.readCodes()).find((c) => c.name === other.name)!;
    expect(fresh.code).not.toBe(other.code);
    expect(game.guests.filter((g) => g !== other).every((g) => g.code !== fresh.code)).toBe(true);
    // A new code isn't a removal: the phone just goes back to the code screen.
    await expect(other.page).toHaveURL(/\/$/);
    await expect(other.page.getByText("You've been signed out of this game.")).toHaveCount(0);

    await other.page.goto(other.link);
    await expect(other.page).toHaveURL(/\/$/);
    await expect(other.page.getByText(/^That link's code didn't work/)).toBeVisible();

    await other.page.goto(fresh.link);
    await expect(other.page).toHaveURL(/\/play$/);
    await expect(other.page.getByText(other.name, { exact: true }).first()).toBeVisible();
    await expect(other.page.getByRole("group", { name: "Players" })).toBeVisible();
  } finally {
    await game.close();
  }
});
