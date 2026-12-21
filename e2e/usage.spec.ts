/**
 * The "Other game sites" section of /admin, and the collector static sites call. The site table is
 * the made-up USAGE_SITES that e2e/serve.mjs sets. Nothing else in the suite writes usage, so the
 * section starts empty.
 */
import { expect, test } from "@playwright/test";

test("the game log shows other game sites, and the collector only counts allowed sites", async ({ browser, baseURL }) => {
  const key = process.env.E2E_ADMIN_KEY!;
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": "203.0.113.90" } });
  const admin = await ctx.newPage();

  await admin.goto("/admin");
  await admin.getByLabel("Admin key").fill(key);
  await admin.getByRole("button", { name: "Open the log" }).click();
  const section = admin.getByRole("region", { name: "Other game sites" });
  await expect(section.getByRole("heading", { name: "Other game sites" })).toBeVisible();
  await expect(section.getByText("No activity yet.")).toBeVisible();

  // A disallowed origin gets the same empty 204 and no CORS grant, and nothing shows up.
  const body = JSON.stringify({ site: "demo-quiz", event: "quiz-start" });
  const refused = await ctx.request.post("/api/usage", { headers: { origin: "https://evil.example", "content-type": "text/plain" }, data: body });
  expect(refused.status()).toBe(204);
  expect(await refused.text()).toBe("");
  expect(refused.headers()["access-control-allow-origin"]).toBeUndefined();
  const preflight = await ctx.request.fetch("/api/usage", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  expect(preflight.status()).toBe(204);
  // A site with labels but no origins is never counted, even from a listed origin.
  const unlisted = await ctx.request.post("/api/usage", {
    headers: { origin: "https://quiz.example.com", "content-type": "text/plain" },
    data: JSON.stringify({ site: "demo-cards", event: "deal-start" }),
  });
  expect(unlisted.status()).toBe(204);
  await admin.reload();
  await expect(section.getByText("No activity yet.")).toBeVisible();

  // The site's own origin is counted, with its place.
  const ok = await ctx.request.post("/api/usage", {
    headers: { origin: "https://quiz.example.com", "content-type": "text/plain", "x-vercel-ip-city": "Frisco", "x-vercel-ip-country-region": "TX" },
    data: body,
  });
  expect(ok.status()).toBe(204);
  expect(ok.headers()["access-control-allow-origin"]).toBe("https://quiz.example.com");
  await admin.reload();
  const row = section.getByRole("row").filter({ hasText: "Demo Quiz" });
  await expect(row).toContainText("Quizzes started 1");
  await expect(row).toContainText("Frisco, TX 1");
  await expect(section.getByText("1 site used in the last 30 days.")).toBeVisible();

  // Phone layout: the row still reads as one card.
  await admin.setViewportSize({ width: 390, height: 844 });
  await expect(row).toContainText("Demo Quiz");
  await ctx.close();
});
