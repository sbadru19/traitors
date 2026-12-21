// The e2e server: `next build`, then `next start` on the port Playwright chose.
//
// It must never reach the real game's Redis. Three layers make sure of it:
// 1. Every KV_*, REDIS*, UPSTASH_* and VERCEL* variable is dropped from the environment.
// 2. __NEXT_PROCESSED_ENV tells Next its env files are already applied, so .env.local is not merged in.
// 3. The running server loads offline-guard.cjs, which refuses any outbound connection.
// With no Redis variables the app falls back to its in-memory store.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const port = process.env.E2E_PORT;
if (!port) {
  console.error("E2E_PORT is not set. Run the suite with `npm run e2e`.");
  process.exit(1);
}

const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(KV_|REDIS|UPSTASH_|VERCEL)/i.test(k)));
Object.assign(env, {
  SESSION_SECRET: randomBytes(32).toString("hex"),
  // The game log's key: the one playwright.config.ts made for this run, never one from the shell.
  ADMIN_KEY: process.env.E2E_ADMIN_KEY ?? "",
  // A made-up site table for e2e/usage.spec.ts, never one from the shell.
  USAGE_SITES: JSON.stringify({
    "demo-quiz": { name: "Demo Quiz", events: { "quiz-start": "Quizzes started" }, origins: ["https://quiz.example.com"], accept: ["quiz-start"] },
    "demo-cards": { name: "Demo Cards", events: { "deal-start": "Deals" } },
  }),
  __NEXT_PROCESSED_ENV: "true",
  NEXT_TELEMETRY_DISABLED: "1",
});
delete env.NODE_ENV;

const build = spawnSync(process.execPath, [nextBin, "build"], { stdio: "inherit", env });
if (build.status !== 0) process.exit(build.status ?? 1);

const server = spawn(process.execPath, [nextBin, "start", "-p", port, "-H", "localhost"], {
  stdio: "inherit",
  env: { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --require=./e2e/offline-guard.cjs`.trim() },
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig));
server.on("exit", (code) => process.exit(code ?? 0));
