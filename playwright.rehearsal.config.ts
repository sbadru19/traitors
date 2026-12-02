import { defineConfig } from "@playwright/test";

/**
 * The rehearsal: one whole game on the real site. The host and TV open in windows on screen so a
 * person can watch; the twenty phones run headless. Run it with `npm run rehearsal`. It closes
 * its own game at the end.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "rehearsal.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 45 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.REHEARSAL_URL ?? "https://traitors.mithani.site",
    headless: true,
    browserName: "chromium",
    actionTimeout: 20_000,
    trace: "retain-on-failure",
  },
});
