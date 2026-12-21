import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ADMIN_COOKIE, adminFrom, adminKey, adminLogin, adminToken, loadAdmin } from "@/lib/admin";
import { GameError } from "@/lib/engine";
import { GAMELOG_KEY } from "@/lib/gamelog";
import { createGameSchema, HOST_NAME_MISSING, parseCreateGame } from "@/lib/schemas";
import { USAGE_INDEX, usageDayKey } from "@/lib/usage";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { When } from "@/app/admin/client";
import { hostFrom, playerFrom } from "@/lib/http";
import { Service } from "@/lib/service";
import { HOST_COOKIE, PLAYER_COOKIE, sign } from "@/lib/session";
import { MemoryStore } from "@/lib/store";

const KEY = "correct-horse-battery-staple";
const jar = (c: Record<string, string>) => (name: string) => c[name];

afterEach(() => vi.unstubAllEnvs());

describe("the admin key", () => {
  it("fails closed when ADMIN_KEY is unset or shorter than 16 characters", async () => {
    vi.stubEnv("ADMIN_KEY", "");
    expect(adminKey()).toBeNull();
    expect(await adminLogin("", "1.2.3.4", new Service(new MemoryStore()))).toBe("off");
    vi.stubEnv("ADMIN_KEY", "fifteen-chars!!");
    expect(adminKey()).toBeNull();
    expect(await adminLogin("fifteen-chars!!", "1.2.3.4", new Service(new MemoryStore()))).toBe("off");
    // Even a cookie minted while it was on stops working.
    vi.stubEnv("ADMIN_KEY", KEY);
    const token = adminToken();
    vi.stubEnv("ADMIN_KEY", "short");
    expect(adminFrom(jar({ [ADMIN_COOKIE]: token }))).toBe(false);
  });

  it("rejects a wrong key and accepts the right one", async () => {
    vi.stubEnv("ADMIN_KEY", KEY);
    const svc = new Service(new MemoryStore());
    expect(await adminLogin("wrong-key-wrong-key", "1.2.3.4", svc)).toBe("wrong");
    expect(await adminLogin("", "1.2.3.4", svc)).toBe("wrong");
    const ok = await adminLogin(KEY, "1.2.3.4", svc);
    expect(typeof ok === "object" && ok.token).toBeTruthy();
    if (typeof ok !== "object") throw new Error("expected a token");
    expect(adminFrom(jar({ [ADMIN_COOKIE]: ok.token }))).toBe(true);
  });

  it("slows an address down after five wrong keys in an hour, even for the right key", async () => {
    vi.stubEnv("ADMIN_KEY", KEY);
    const svc = new Service(new MemoryStore());
    for (let i = 0; i < 5; i++) expect(await adminLogin(`guess-number-${i}-xxxx`, "5.6.7.8", svc)).toBe("wrong");
    expect(await adminLogin("guess-number-6-xxxx", "5.6.7.8", svc)).toBe("slow");
    expect(await adminLogin(KEY, "5.6.7.8", svc)).toBe("slow");
    // Another address is unaffected, and right keys don't use up the limit.
    for (let i = 0; i < 8; i++) expect(typeof (await adminLogin(KEY, "9.9.9.9", svc))).toBe("object");
  });

  it("can't be forged from a host or player cookie, and its cookie opens nothing else", () => {
    vi.stubEnv("ADMIN_KEY", KEY);
    const hostToken = sign({ host: 1, g: "party" });
    const playerToken = sign({ g: "party", p: "p1", s: 0 });
    expect(adminFrom(jar({ [ADMIN_COOKIE]: hostToken }))).toBe(false);
    expect(adminFrom(jar({ [ADMIN_COOKIE]: playerToken }))).toBe(false);
    expect(adminFrom(jar({ [HOST_COOKIE]: hostToken }))).toBe(false);
    expect(adminFrom(jar({ [ADMIN_COOKIE]: sign({ admin: 1 }) }))).toBe(false);
    expect(adminFrom(jar({ [ADMIN_COOKIE]: "garbage" }))).toBe(false);
    expect(adminFrom(jar({}))).toBe(false);
    const admin = adminToken();
    expect(hostFrom(jar({ [HOST_COOKIE]: admin }))).toBeNull();
    expect(playerFrom(jar({ [PLAYER_COOKIE]: admin }))).toBeNull();
    expect(ADMIN_COOKIE).not.toBe(HOST_COOKIE);
    expect(ADMIN_COOKIE).not.toBe(PLAYER_COOKIE);
  });

  it("stops working when the key changes", () => {
    vi.stubEnv("ADMIN_KEY", KEY);
    const token = adminToken();
    vi.stubEnv("ADMIN_KEY", "a-brand-new-admin-key");
    expect(adminFrom(jar({ [ADMIN_COOKIE]: token }))).toBe(false);
  });

  it("never puts the key itself in the cookie", () => {
    vi.stubEnv("ADMIN_KEY", KEY);
    const token = adminToken();
    expect(token).not.toContain(KEY);
    expect(Buffer.from(token.split(".")[0], "base64url").toString()).not.toContain(KEY);
  });
});

describe("loading the admin page", () => {
  const NOW = Date.UTC(2026, 11, 20, 18);
  async function world() {
    const store = new MemoryStore();
    const svc = new Service(store);
    await svc.createGame({ slug: "party", hostName: "Ann", names: ["A", "B", "C"] }, undefined, NOW);
    await store.hset(usageDayKey("demo-draw", "2026-12-20"), "e:play", "3");
    await store.hset(USAGE_INDEX, "demo-draw:2026-12-20", "1");
    return { store, svc };
  }
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("loads both parts", async () => {
    const { store, svc } = await world();
    const { log, usage } = await loadAdmin(svc, store, NOW);
    expect(log?.rows.map((r) => r.slug)).toEqual(["party"]);
    expect(usage?.rows.map((r) => r.site)).toEqual(["demo-draw"]);
  });

  it("still loads the game log when the usage read fails", async () => {
    const { store, svc } = await world();
    vi.spyOn(store, "hgetallMany").mockRejectedValue(new Error("network"));
    const err = quiet();
    try {
      const { log, usage } = await loadAdmin(svc, store, NOW);
      expect(log?.rows).toHaveLength(1);
      expect(usage).toBeNull();
    } finally {
      err.mockRestore();
    }
  });

  it("still loads the usage when the game log read fails", async () => {
    const { store, svc } = await world();
    const real = store.hgetall.bind(store);
    vi.spyOn(store, "hgetall").mockImplementation(async (k) => {
      if (k === GAMELOG_KEY) throw new Error("WRONGTYPE");
      return real(k);
    });
    const err = quiet();
    try {
      const { log, usage } = await loadAdmin(svc, store, NOW);
      expect(log).toBeNull();
      expect(usage?.rows).toHaveLength(1);
    } finally {
      err.mockRestore();
    }
  });

  it("marks the usage part failed when its index can't be read", async () => {
    const { store, svc } = await world();
    const real = store.hgetall.bind(store);
    vi.spyOn(store, "hgetall").mockImplementation(async (k) => {
      if (k === USAGE_INDEX) throw new Error("WRONGTYPE");
      return real(k);
    });
    const err = quiet();
    try {
      const { log, usage } = await loadAdmin(svc, store, NOW);
      expect(log?.rows).toHaveLength(1);
      expect(usage).toBeNull();
    } finally {
      err.mockRestore();
    }
  });
});

describe("a time on the admin page", () => {
  it("shows Unknown instead of throwing on a date that can't be shown", () => {
    for (const ms of [NaN, Infinity, 1e300, -1e300]) expect(renderToString(createElement(When, { ms }))).toContain("Unknown");
  });

  it("renders a real time with its machine-readable date", () => {
    expect(renderToString(createElement(When, { ms: 0 }))).toContain('dateTime="1970-01-01T00:00:00.000Z"');
  });
});

describe("the create request without a host name", () => {
  const base = { slug: "party", names: [] as string[] };
  it("asks for the name and says to reload when the box is missing", () => {
    expect(HOST_NAME_MISSING).toBe("Add your name to create the game. If you don't see a box for it, reload this page.");
    for (const body of [base, { ...base, hostName: "" }, { ...base, hostName: "   " }]) {
      expect(() => parseCreateGame(body)).toThrow(GameError);
      expect(() => parseCreateGame(body)).toThrow(HOST_NAME_MISSING);
    }
  });

  it("keeps the usual refusal for anything else wrong", () => {
    expect(() => parseCreateGame({ ...base, hostName: "x".repeat(41) })).toThrow(z.ZodError);
    expect(() => parseCreateGame({ hostName: "Ann", names: [] })).toThrow(z.ZodError);
    expect(() => parseCreateGame({ ...base, hostName: 5 })).toThrow(z.ZodError);
    expect(() => parseCreateGame(null)).toThrow(z.ZodError);
    expect(parseCreateGame({ ...base, hostName: " Ann " })).toEqual(createGameSchema.parse({ ...base, hostName: " Ann " }));
  });
});
