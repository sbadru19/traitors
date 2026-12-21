import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

/**
 * One free port per run. Workers re-read this file, so the port is kept in the environment they
 * inherit rather than picked again.
 */
function freePort(): string {
  const script = "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})";
  return execFileSync(process.execPath, ["-e", script]).toString().trim();
}
process.env.E2E_PORT ??= freePort();
// A throwaway admin key for the test server's game log, made fresh each run. Never a real one.
process.env.E2E_ADMIN_KEY ??= `e2e-${randomBytes(18).toString("hex")}`;
const baseURL = `http://localhost:${process.env.E2E_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.spec.ts",
  // Every spec drives the one server's one current game, so specs run one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 15 * 60_000,
  // Phones poll every 3 s and the TV every 2 s; 10 s covers a missed poll or two.
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { baseURL, headless: true, browserName: "chromium", actionTimeout: 15_000, trace: "retain-on-failure" },
  webServer: {
    command: "node e2e/serve.mjs",
    url: `${baseURL}/`,
    timeout: 5 * 60_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
