/**
 * The wizard asks who is hosting, and the private game log at /admin lists the game it made. The
 * test server's ADMIN_KEY is a throwaway one playwright.config.ts makes for each run.
 */
import { expect, test } from "@playwright/test";

const HOST_NAME = "Wizard Hostington";

test("the wizard needs the host's name, and the game log lists the game behind its key", async ({ browser, baseURL }) => {
  const key = process.env.E2E_ADMIN_KEY!;
  expect(key.length).toBeGreaterThanOrEqual(16);
  const slug = `log-${Date.now().toString(36)}`;

  // An address of its own: the rest of the suite uses up what one address may create in an hour.
  const hostCtx = await browser.newContext({ baseURL, viewport: { width: 430, height: 932 }, extraHTTPHeaders: { "x-forwarded-for": "203.0.113.77" } });
  const host = await hostCtx.newPage();
  await host.goto("/new");
  await host.evaluate(() => window.localStorage.clear());
  await host.reload();
  await host.getByLabel("What the TV calls it").fill("Log Night");
  await host.getByLabel("Its address").fill(slug);
  await host.getByRole("button", { name: "Next" }).click();
  await expect(host.getByText("Add your name.")).toBeVisible();
  await expect(host.getByRole("heading", { name: "Name the game" })).toBeVisible();
  await expect(host.getByText("So we know who's hosting. Guests don't see it.")).toBeVisible();

  await host.getByLabel("Your name").fill(HOST_NAME);
  await host.getByRole("button", { name: "Next" }).click();
  await expect(host.getByRole("heading", { name: "Who's playing" })).toBeVisible();
  const create = host.getByRole("button", { name: "Create the game" });
  for (let i = 0; i < 8 && !(await create.isVisible()); i++) await host.getByRole("button", { name: "Next" }).click();
  await expect(host.getByText(HOST_NAME)).toBeVisible();
  await create.click();
  await expect(host.getByText("Your game is ready")).toBeVisible();

  // The TV never shows who is hosting.
  const tv = await (await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 } })).newPage();
  await tv.goto(`/${slug}/tv`);
  await expect(tv.getByRole("heading", { name: "Welcome to Traitors" })).toBeVisible();
  expect(await tv.content()).not.toContain("Hostington");

  const adminCtx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-forwarded-for": "203.0.113.78" } });
  const admin = await adminCtx.newPage();

  // Nothing opens without signing in.
  const blocked = await adminCtx.request.post("/api/admin/catch-up", { headers: { origin: baseURL! } });
  expect(blocked.status()).toBe(401);

  await admin.goto("/admin");
  await expect(admin.getByRole("heading", { name: "Game log" })).toBeVisible();
  await expect(admin.getByText(slug)).toHaveCount(0);
  await admin.getByLabel("Admin key").fill("not-the-key-at-all-sorry");
  await admin.getByRole("button", { name: "Open the log" }).click();
  await expect(admin.getByText("That didn't work. Check the key")).toBeVisible();
  await expect(admin.getByRole("link", { name: `/${slug}` })).toHaveCount(0);

  await admin.getByLabel("Admin key").fill(key);
  await admin.getByRole("button", { name: "Open the log" }).click();
  const link = admin.getByRole("link", { name: `/${slug}` });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", `/${slug}`);
  const row = admin.getByRole("row").filter({ has: link });
  await expect(row).toContainText("Log Night");
  await expect(row).toContainText(HOST_NAME);
  await expect(row).toContainText("Guests sign in");
  await expect(row).toContainText("Live");
  // Nothing in the URL or the page carries the key.
  expect(admin.url()).not.toContain(key);
  expect(await admin.content()).not.toContain(key);

  // The catch-up is safe to press twice: the game is already in the log.
  await admin.getByRole("button", { name: "Add games that are already running" }).click();
  await expect(admin.getByRole("status")).toBeVisible();
  await admin.getByRole("button", { name: "Add games that are already running" }).click();
  await expect(admin.getByRole("status")).toHaveText("Nothing new to add.");
  await expect(admin.getByRole("link", { name: `/${slug}` })).toHaveCount(1);

  await admin.getByRole("button", { name: "Sign out" }).click();
  await expect(admin.getByLabel("Admin key")).toBeVisible();
  await admin.reload();
  await expect(admin.getByLabel("Admin key")).toBeVisible();

  // The owner's private link signs in with nothing to type, and a wrong one opens nothing.
  await admin.goto("/admin/open/not-the-key-at-all-sorry");
  await expect(admin).toHaveURL(/\/admin$/);
  await expect(admin.getByLabel("Admin key")).toBeVisible();
  await admin.goto(`/admin/open/${key}`);
  await expect(admin).toHaveURL(/\/admin$/);
  await expect(admin.getByRole("link", { name: `/${slug}` })).toBeVisible();
  expect(await admin.content()).not.toContain(key);
});

test("a create request from a wizard opened before the name box asks for the name plainly", async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": "203.0.113.79", origin: baseURL! } });
  const res = await api.post("/api/games", { data: { slug: `old-${Date.now().toString(36)}`, names: [], settings: { selfJoin: true } } });
  expect(res.ok()).toBe(false);
  expect((await res.json()).error).toBe("Add your name to create the game. If you don't see a box for it, reload this page.");
  const bad = await api.post("/api/games", { data: { slug: 5, hostName: "Ann", names: [] } });
  expect((await bad.json()).error).toBe("That request didn't look right.");
  await api.dispose();
});
