/**
 * A game guests sign themselves into, through the real pages: the TV shows the QR code and each
 * name as it lands, phones sign up at the door by name, the host closes sign-ups, takes the rules
 * suggested for the headcount, and deals.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const GUESTS = ["Maya", "Ben", "Carla", "Dev", "Esther", "Farid", "Gia"];

test("guests sign up at the door by name, then the host closes sign-ups and deals", async ({ browser, baseURL }) => {
  const contexts: BrowserContext[] = [];
  const ctx = async (viewport: { width: number; height: number }) => {
    const c = await browser.newContext({ baseURL, viewport });
    contexts.push(c);
    return c;
  };
  const slug = `door-${Date.now().toString(36)}`;

  // The host creates the game the way the wizard's last step does: no names, sign-ups on.
  const hostCtx = await ctx({ width: 430, height: 932 });
  const host = await hostCtx.newPage();
  await host.goto("/new");
  const made = await hostCtx.request.post("/api/games", {
    data: { slug, hostName: "E2E Host", names: [], settings: { selfJoin: true, title: "Sam's Birthday" } },
    // An address of its own: the rest of the suite already creates the six games one address may in an hour.
    headers: { origin: baseURL!, "x-forwarded-for": "203.0.113.40" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await host.goto(`/${slug}/host`);
  await expect(host.getByRole("heading", { name: "Sign-ups" })).toBeVisible();
  await expect(host.getByText("Open. 0 in so far.")).toBeVisible();
  // Nobody to list: the names box is gone.
  await expect(host.getByLabel(/Guest names, one per line/)).toHaveCount(0);

  const tv = await (await ctx({ width: 1920, height: 1080 })).newPage();
  await tv.goto(`/${slug}/tv`);
  await expect(tv.getByRole("heading", { name: "Welcome to Traitors" })).toBeVisible();
  await expect(tv.getByText("Want to play? Scan this, or go to")).toBeVisible();
  await expect(tv.getByAltText("QR code to join the game")).toBeVisible();

  // The host swaps the PIN the wizard gave for one of their own; a second phone gets in with it.
  await host.getByText("Change the PIN").click();
  await host.getByLabel("New PIN, six digits").fill("246 810");
  await host.getByRole("button", { name: "Save" }).click();
  await expect(host.getByText("PIN 246 810")).toBeVisible();
  const coHost = await (await ctx(PHONE)).newPage();
  await coHost.goto(`/${slug}/host`);
  await coHost.getByLabel("Host PIN").fill((await made.json()).pin);
  await coHost.getByRole("button", { name: "Open the host screen" }).click();
  await expect(coHost.getByText(/doesn't open this game/)).toBeVisible();
  await coHost.getByLabel("Host PIN").fill("246810");
  await coHost.getByRole("button", { name: "Open the host screen" }).click();
  await expect(coHost.getByRole("heading", { name: "Sign-ups" })).toBeVisible();
  await coHost.close();

  // The door asks for a first name and nothing else while sign-ups are open.
  const door = await (await ctx(PHONE)).newPage();
  await door.goto(`/${slug}`);
  await expect(door.getByLabel("Your first name")).toBeVisible();
  await expect(door.getByText(/another phone/)).toHaveCount(0);
  await expect(door.getByLabel(/code/i)).toHaveCount(0);
  await door.close();

  // Each guest opens the address behind the QR code and types a name.
  const phones: Page[] = [];
  for (const name of GUESTS) {
    const page = await (await ctx(PHONE)).newPage();
    await page.goto(`/${slug}`);
    await expect(page.getByText("Type your first name to take your seat.")).toBeVisible();
    await page.getByLabel("Your first name").fill(name);
    await page.getByRole("button", { name: "Take your seat" }).click();
    await page.waitForURL("**/play");
    await expect(page.getByRole("heading", { name: "You're in" })).toBeVisible();
    await expect(page.getByText(/come back with your code/)).toBeVisible();
    phones.push(page);
  }
  for (const name of GUESTS) await expect(tv.getByRole("listitem").filter({ hasText: name })).toBeVisible();
  await expect(tv.getByText("7 in so far")).toBeVisible();

  // A name someone took is refused, with a way forward.
  const dupe = await (await ctx(PHONE)).newPage();
  await dupe.goto(`/${slug}`);
  await dupe.getByLabel("Your first name").fill("maya");
  await dupe.getByRole("button", { name: "Take your seat" }).click();
  await expect(dupe.getByRole("main").getByRole("alert")).toContainText("already signed up");

  // A phone that already has a seat is sent back to it, not asked again.
  await phones[0].goto(`/${slug}`);
  await expect(phones[0].getByText("You're in, Maya.")).toBeVisible();
  await phones[0].getByRole("link", { name: "Back to your seat" }).click();
  await phones[0].waitForURL("**/play");

  // The host adds someone without a phone handy; the TV shows the code to type.
  await host.getByLabel("Add a guest yourself").fill("Grandma");
  await host.getByRole("button", { name: "Add", exact: true }).click();
  await expect(tv.getByRole("listitem").filter({ hasText: "Grandma" })).toBeVisible();

  // The host closes sign-ups: the door asks for a code, and a new name is turned away.
  await host.getByRole("button", { name: "Close sign-ups" }).click();
  await expect(host.getByText(/Closed at 8\./)).toBeVisible();
  await expect(tv.getByText("Sign-ups are closed.", { exact: true })).toBeVisible();
  await dupe.goto(`/${slug}`);
  await expect(dupe.getByText(/Sign-ups are closed\./)).toBeVisible();
  await expect(dupe.getByLabel("Your first name")).toHaveCount(0);
  const late = await dupe.context().request.post("/api/register", { data: { game: slug, name: "Latecomer" }, headers: { origin: baseURL! } });
  expect(late.status()).toBe(409);

  // The rules suggested for eight players, one tap.
  await expect(host.getByText(/Suggested: 2 Traitors, 1 murdered a night, 1 banished at each Round Table, Fire of Truth at 3 left\./)).toBeVisible();
  await host.getByRole("button", { name: "Use the suggested rules" }).click();
  await expect(host.getByText(/That's what is set\./)).toBeVisible();

  // Grandma signs in with her code from the Codes list, then the host deals.
  const state = async () => (await (await hostCtx.request.get("/api/host/state?v=-1")).json()).view;
  const grandma = (await state()).players.find((p: { name: string }) => p.name === "Grandma");
  const gPage = await (await ctx(PHONE)).newPage();
  await gPage.goto(`/j/${grandma.code}`);
  await gPage.waitForURL("**/play");

  await host.getByRole("button", { name: /^Deal roles \(8 of 8 in\)/ }).click();
  await expect(tv.getByText(/Check your phone/i)).toBeVisible();
  const v = await state();
  expect(v.phase).toBe("reveal");
  expect(v.settings).toMatchObject({ traitors: 2, murders: 1, banishments: 1, endgameAt: 3 });
  expect(v.allegiance.filter((p: { role: string }) => p.role === "traitor")).toHaveLength(2);
  for (const page of phones) await expect(page.getByText(/hold/i).first()).toBeVisible();

  await Promise.all(contexts.map((c) => c.close().catch(() => {})));
});
