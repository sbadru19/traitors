import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/store";
import {
  chicagoDay, collectUsage, corsOrigin, parseUsageDay, parseUsageSites, placeFrom, readUsage, time, USAGE_INDEX, usageDayKey, usageSites,
} from "@/lib/usage";

// 2026-12-20 18:00 UTC is noon in Chicago.
const NOON = Date.UTC(2026, 11, 20, 18, 0, 0);
const DAY = 24 * 3600 * 1000;

const QUIZ = "https://quiz.example.com";
const DRAW = "https://draw.example.org";
const DRAW_WWW = "https://www.draw.example.org";

/** Made-up sites: two the collector takes, one shown on the page only. */
const CONFIG = {
  "demo-quiz": { name: "Demo Quiz", events: { "quiz-start": "Quizzes started" }, origins: [QUIZ], accept: ["quiz-start"] },
  "demo-draw": { name: "Demo Draw", events: { play: "Plays", "sketch-turn": "Sketch turns" }, origins: [DRAW, DRAW_WWW], accept: ["play"] },
  "demo-cards": { name: "Demo Cards", events: { "deal-start": "Deals" } },
};
const SITES = parseUsageSites(JSON.stringify(CONFIG));

afterEach(() => vi.unstubAllEnvs());

function beacon(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/usage", {
    method: "POST",
    headers: { "content-type": "text/plain;charset=UTF-8", "x-forwarded-for": "198.51.100.7", ...headers },
    body,
  });
}
const send = (site: string, event: string, origin: string | null, extra: Record<string, string> = {}) =>
  beacon(JSON.stringify({ site, event }), { ...(origin ? { origin } : {}), ...extra });

/** Every key the store holds, with its contents. */
async function dump(store: MemoryStore) {
  const keys = await store.scan("*");
  return keys.filter((k) => !k.startsWith("rl:")).sort();
}

describe("the Chicago day", () => {
  it("is the calendar day in America/Chicago, not UTC", () => {
    expect(chicagoDay(NOON)).toBe("2026-12-20");
    // 03:30 UTC on the 21st is still 21:30 on the 20th in Chicago.
    expect(chicagoDay(Date.UTC(2026, 11, 21, 3, 30))).toBe("2026-12-20");
    expect(chicagoDay(Date.UTC(2026, 11, 21, 6, 1))).toBe("2026-12-21");
    // Summer time: 04:59 UTC on July 5 is 23:59 on July 4 in Chicago.
    expect(chicagoDay(Date.UTC(2026, 6, 5, 4, 59))).toBe("2026-07-04");
  });
});

describe("the place", () => {
  it("is City, Region from the request headers", () => {
    expect(placeFrom("Frisco", "TX")).toBe("Frisco, TX");
  });
  it("decodes a URL-encoded city, keeping the raw value when it can't be decoded", () => {
    expect(placeFrom("San%20Antonio", "TX")).toBe("San Antonio, TX");
    expect(placeFrom("S%C3%A3o%20Paulo", "SP")).toBe("São Paulo, SP");
    expect(placeFrom("Bad%E0%A4%A", "TX")).toBe("Bad%E0%A4%A, TX");
  });
  it("uses either part alone when only one is there", () => {
    expect(placeFrom("Frisco", null)).toBe("Frisco");
    expect(placeFrom(null, "TX")).toBe("TX");
    expect(placeFrom("  ", "TX")).toBe("TX");
  });
  it("is null when neither is there", () => {
    expect(placeFrom(null, null)).toBeNull();
    expect(placeFrom("", " ")).toBeNull();
  });
  it("is cut to 60 characters", () => {
    expect(placeFrom("x".repeat(80), "TX")).toBe("x".repeat(60));
    expect(placeFrom("x".repeat(58), "TX")!.length).toBe(60);
  });
});

describe("the site table in USAGE_SITES", () => {
  const empty = { sites: new Map(), origins: new Set() };

  it("parses names, event labels, origins, and accepted events", () => {
    expect(SITES.sites.get("demo-quiz")).toEqual({
      name: "Demo Quiz", events: new Map([["quiz-start", "Quizzes started"]]), origins: [QUIZ], accept: ["quiz-start"],
    });
    expect(SITES.sites.get("demo-cards")).toEqual({ name: "Demo Cards", events: new Map([["deal-start", "Deals"]]), origins: [], accept: [] });
    expect([...SITES.origins].sort()).toEqual([QUIZ, DRAW, DRAW_WWW].sort());
  });

  it("is empty when unset, empty, not JSON, or the wrong shape", () => {
    for (const raw of [undefined, "", "   ", "{nope", "null", "[]", '"demo-quiz"', "42", "true", '[{"demo-quiz":{}}]']) {
      expect(parseUsageSites(raw)).toEqual(empty);
    }
  });

  it("skips a malformed entry and keeps the good one beside it", () => {
    const s = parseUsageSites(JSON.stringify({
      "demo-quiz": CONFIG["demo-quiz"],
      "Bad Id!": { name: "Bad" },
      "demo-list": ["not", "an", "object"],
      "demo-null": null,
      "demo-text": "Demo Text",
      ["x".repeat(33)]: { name: "Too long an id" },
    }));
    expect([...s.sites.keys()]).toEqual(["demo-quiz"]);
    expect([...s.origins]).toEqual([QUIZ]);
  });

  it("drops a field of the wrong type and keeps the rest of the entry", () => {
    const s = parseUsageSites(JSON.stringify({
      "demo-quiz": { name: 7, events: ["quiz-start"], origins: QUIZ, accept: "quiz-start" },
      "demo-draw": { name: "Demo Draw", events: { play: "Plays", "Bad Event": "x", "sketch-turn": 3 }, origins: [DRAW, 5], accept: ["play", 9, "Bad Event"] },
    }));
    expect(s.sites.get("demo-quiz")).toEqual({ events: new Map(), origins: [], accept: [] });
    expect(s.sites.get("demo-draw")).toEqual({ name: "Demo Draw", events: new Map([["play", "Plays"]]), origins: [DRAW], accept: ["play"] });
  });

  it("takes only https origins with no path, query, or credentials", () => {
    const s = parseUsageSites(JSON.stringify({
      "demo-quiz": {
        origins: [
          "http://quiz.example.com", "https://quiz.example.com/play", "https://quiz.example.com?x=1", "https://quiz.example.com#top",
          "https://user:pw@quiz.example.com", "quiz.example.com", "ftp://quiz.example.com", "https://", "",
          "https://quiz.example.com/", "https://quiz.example.com:8443",
        ],
        accept: ["quiz-start"],
      },
    }));
    expect(s.sites.get("demo-quiz")!.origins).toEqual([QUIZ, "https://quiz.example.com:8443"]);
  });

  it("caps the table at 40 sites and cuts labels to 60 characters", () => {
    const many: Record<string, unknown> = {};
    for (let i = 1; i <= 50; i++) many[`demo-${i}`] = { name: `Demo ${i}` };
    const s = parseUsageSites(JSON.stringify(many));
    expect(s.sites.size).toBe(40);
    expect(s.sites.has("demo-40")).toBe(true);
    expect(s.sites.has("demo-41")).toBe(false);

    const long = parseUsageSites(JSON.stringify({ "demo-quiz": { name: `Demo ${"q".repeat(80)}`, events: { "quiz-start": "\u0007Quiz\u200b ".concat("z".repeat(80)) } } }));
    const site = long.sites.get("demo-quiz")!;
    expect(site.name!.length).toBe(60);
    expect(site.events.get("quiz-start")!.length).toBe(60);
    expect(site.events.get("quiz-start")!.startsWith("Quiz z")).toBe(true);
  });

  it("is read from the environment and cached until the value changes", () => {
    vi.stubEnv("USAGE_SITES", JSON.stringify(CONFIG));
    const a = usageSites();
    expect(a.sites.get("demo-quiz")?.name).toBe("Demo Quiz");
    expect(usageSites()).toBe(a);
    vi.stubEnv("USAGE_SITES", "{nope");
    expect(usageSites()).toEqual(empty);
    vi.stubEnv("USAGE_SITES", "");
    expect(usageSites()).toEqual(empty);
  });
});

describe("reading one day's hash", () => {
  const labels = SITES.sites.get("demo-draw")!.events;

  it("parses first, last, events, and places, with the site's event labels", () => {
    const d = parseUsageDay({ first: "1000", last: "2000", play: "1", "e:play": "6", "e:sketch-turn": "4", "p:Frisco, TX": "10", "p:Plano, TX": "2" }, labels);
    expect(d.first).toBe(1000);
    expect(d.last).toBe(2000);
    expect(d.events).toEqual([
      { name: "play", label: "Plays", count: 6 },
      { name: "sketch-turn", label: "Sketch turns", count: 4 },
    ]);
    expect(d.places).toEqual([
      { label: "Frisco, TX", count: 10 },
      { label: "Plano, TX", count: 2 },
    ]);
  });

  it("shows an event with no label by its name, labels or not", () => {
    expect(parseUsageDay({ "e:play": "2" }).events).toEqual([{ name: "play", label: "play", count: 2 }]);
    expect(parseUsageDay({ "e:constructor": "2" }, labels).events).toEqual([{ name: "constructor", label: "constructor", count: 2 }]);
  });

  it("ignores fields it doesn't know and shows an unknown event by its name", () => {
    const d = parseUsageDay({ first: "1000", ip: "1.2.3.4", "x:thing": "9", "e:brand-new": "3", "<script>": "1", "e:": "4", "p:": "5" }, labels);
    expect(d.events).toEqual([{ name: "brand-new", label: "brand-new", count: 3 }]);
    expect(d.places).toEqual([]);
    expect(JSON.stringify(d)).not.toContain("1.2.3.4");
    expect(JSON.stringify(d)).not.toContain("script");
  });

  it("tolerates a missing or malformed hash", () => {
    expect(parseUsageDay({})).toEqual({ first: null, last: null, events: [], places: [] });
    expect(parseUsageDay(null)).toEqual({ first: null, last: null, events: [], places: [] });
    expect(parseUsageDay("oops" as unknown as Record<string, string>)).toEqual({ first: null, last: null, events: [], places: [] });
    const d = parseUsageDay({ first: "soon", last: "-5", "e:play": "lots", "e:quiz-start": "-2", "p:Frisco, TX": "NaN" });
    expect(d).toEqual({ first: null, last: null, events: [], places: [] });
  });

  it("shows at most 12 events and 8 places, each label cut to 60 characters, biggest first", () => {
    const raw: Record<string, string> = {};
    for (let i = 1; i <= 20; i++) raw[`e:event-${i}-${"y".repeat(70)}`] = String(i);
    for (let i = 1; i <= 15; i++) raw[`p:Town ${i} ${"z".repeat(70)}`] = String(i);
    const d = parseUsageDay(raw);
    expect(d.events).toHaveLength(12);
    expect(d.places).toHaveLength(8);
    expect(d.events[0].count).toBe(20);
    expect(d.places[0].count).toBe(15);
    for (const x of [...d.events, ...d.places]) expect(x.label.length).toBeLessThanOrEqual(60);
  });
});

describe("reading every site's usage", () => {
  async function seed(store: MemoryStore, site: string, day: string, fields: Record<string, string>) {
    await store.hset(USAGE_INDEX, `${site}:${day}`, "1");
    for (const [f, v] of Object.entries(fields)) await store.hset(usageDayKey(site, day), f, v);
  }

  it("lists site-days newest first with friendly names, and counts sites used in the last 30 days", async () => {
    const store = new MemoryStore();
    await seed(store, "demo-cards", "2026-12-18", { first: "1", last: "2", "e:deal-start": "6" });
    await seed(store, "demo-draw", "2026-12-20", { first: "3", last: "4", "e:play": "2", "p:Frisco, TX": "2" });
    await seed(store, "mystery-site", "2026-12-19", { "e:boom": "1" });
    await seed(store, "demo-quiz", "2026-10-01", { "e:quiz-start": "1" });
    const u = await readUsage(store, NOON, SITES);
    expect(u.rows.map((r) => [r.site, r.day])).toEqual([
      ["demo-draw", "2026-12-20"],
      ["mystery-site", "2026-12-19"],
      ["demo-cards", "2026-12-18"],
      ["demo-quiz", "2026-10-01"],
    ]);
    expect(u.rows.map((r) => r.name)).toEqual(["Demo Draw", "mystery-site", "Demo Cards", "Demo Quiz"]);
    expect(u.rows[0].events).toEqual([{ name: "play", label: "Plays", count: 2 }]);
    expect(u.rows[2].events).toEqual([{ name: "deal-start", label: "Deals", count: 6 }]);
    expect(u.recentSites).toBe(3);
    expect(u.total).toBe(4);
    expect(u.more).toBe(false);
  });

  it("uses only a site's own labels, so one site's label never names another's event", async () => {
    const store = new MemoryStore();
    await seed(store, "demo-quiz", "2026-12-20", { "e:play": "1" });
    const u = await readUsage(store, NOON, SITES);
    expect(u.rows[0].events).toEqual([{ name: "play", label: "play", count: 1 }]);
  });

  it("still shows every row, by id, with no site table", async () => {
    const store = new MemoryStore();
    await seed(store, "demo-draw", "2026-12-20", { "e:play": "2" });
    for (const raw of [undefined, "", "{nope", "[1,2]"]) {
      const u = await readUsage(store, NOON, parseUsageSites(raw));
      expect(u.rows.map((r) => [r.site, r.name])).toEqual([["demo-draw", "demo-draw"]]);
      expect(u.rows[0].events).toEqual([{ name: "play", label: "play", count: 2 }]);
    }
  });

  it("reads its labels from USAGE_SITES by default", async () => {
    vi.stubEnv("USAGE_SITES", JSON.stringify(CONFIG));
    const store = new MemoryStore();
    await seed(store, "demo-draw", "2026-12-20", { "e:play": "2" });
    expect((await readUsage(store, NOON)).rows[0]).toMatchObject({ name: "Demo Draw", events: [{ name: "play", label: "Plays", count: 2 }] });
  });

  it("reads the index once and every day hash in one round trip", async () => {
    const store = new MemoryStore();
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) await seed(store, "demo-quiz", d, { "e:quiz-start": "1" });
    const hgetall = vi.spyOn(store, "hgetall");
    const many = vi.spyOn(store, "hgetallMany");
    await readUsage(store, NOON, SITES);
    expect(hgetall).toHaveBeenCalledTimes(1);
    expect(hgetall).toHaveBeenCalledWith(USAGE_INDEX);
    expect(many).toHaveBeenCalledTimes(1);
  });

  it("shows only the 120 most recent site-days and says there are more", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 130; i++) await store.hset(USAGE_INDEX, `demo-draw:${chicagoDay(NOON - i * DAY)}`, "1");
    const u = await readUsage(store, NOON, SITES);
    expect(u.rows).toHaveLength(120);
    expect(u.rows[0].day).toBe("2026-12-20");
    expect(u.more).toBe(true);
    expect(u.total).toBe(130);
  });

  it("skips malformed index fields and survives a day key that isn't a hash", async () => {
    const store = new MemoryStore();
    await store.hset(USAGE_INDEX, "nonsense", "1");
    await store.hset(USAGE_INDEX, "demo-draw:yesterday", "1");
    await store.hset(USAGE_INDEX, ":2026-12-20", "1");
    await store.hset(USAGE_INDEX, "demo-cards:2026-12-20", "1");
    await store.set(usageDayKey("demo-cards", "2026-12-20"), "not a hash");
    await store.hset(USAGE_INDEX, "demo-quiz:2026-12-19", "1");
    const u = await readUsage(store, NOON, SITES);
    expect(u.rows.map((r) => [r.site, r.day])).toEqual([
      ["demo-cards", "2026-12-20"],
      ["demo-quiz", "2026-12-19"],
    ]);
    expect(u.rows[0]).toMatchObject({ first: null, last: null, events: [], places: [] });
  });

  it("is empty with no activity", async () => {
    expect(await readUsage(new MemoryStore(), NOON, SITES)).toEqual({ rows: [], total: 0, more: false, recentSites: 0 });
  });
});

describe("the collector", () => {
  it("writes the contract for a site from its own origin", async () => {
    const store = new MemoryStore();
    const r = await collectUsage(send("demo-quiz", "quiz-start", QUIZ, { "x-vercel-ip-city": "Frisco", "x-vercel-ip-country-region": "TX" }), store, NOON, SITES);
    expect(r.allowOrigin).toBe(QUIZ);
    expect(await store.hgetall(USAGE_INDEX)).toEqual({ "demo-quiz:2026-12-20": "1" });
    expect(await store.hgetall("usage:demo-quiz:2026-12-20")).toEqual({
      first: String(NOON), last: String(NOON), "e:quiz-start": "1", "p:Frisco, TX": "1",
    });
    expect(await dump(store)).toEqual(["usage:demo-quiz:2026-12-20", USAGE_INDEX]);
  });

  it("writes a site from either of its origins, keeping first and counting up", async () => {
    const store = new MemoryStore();
    await collectUsage(send("demo-draw", "play", DRAW), store, NOON, SITES);
    const r = await collectUsage(send("demo-draw", "play", DRAW_WWW, { "x-vercel-ip-city": "Plano" }), store, NOON + 5000, SITES);
    expect(r.allowOrigin).toBe(DRAW_WWW);
    expect(await store.hgetall("usage:demo-draw:2026-12-20")).toEqual({
      first: String(NOON), last: String(NOON + 5000), "e:play": "2", "p:Plano": "1",
    });
  });

  it("takes any event in the site's accept list", async () => {
    const store = new MemoryStore();
    const sites = parseUsageSites(JSON.stringify({ "demo-quiz": { origins: [QUIZ], accept: ["quiz-start", "quiz-end"] } }));
    await collectUsage(send("demo-quiz", "quiz-start", QUIZ), store, NOON, sites);
    await collectUsage(send("demo-quiz", "quiz-end", QUIZ), store, NOON, sites);
    expect(await store.hgetall("usage:demo-quiz:2026-12-20")).toMatchObject({ "e:quiz-start": "1", "e:quiz-end": "1" });
  });

  it("reads the site table from USAGE_SITES by default", async () => {
    vi.stubEnv("USAGE_SITES", JSON.stringify(CONFIG));
    const store = new MemoryStore();
    expect((await collectUsage(send("demo-quiz", "quiz-start", QUIZ), store, NOON)).allowOrigin).toBe(QUIZ);
    expect(await dump(store)).toEqual(["usage:demo-quiz:2026-12-20", USAGE_INDEX]);
  });

  it("files a late-evening event under the Chicago day", async () => {
    const store = new MemoryStore();
    await collectUsage(send("demo-draw", "play", DRAW), store, Date.UTC(2026, 11, 21, 3, 30), SITES);
    expect(Object.keys(await store.hgetall(USAGE_INDEX))).toEqual(["demo-draw:2026-12-20"]);
  });

  it("does all its writing in one round trip, and never stores the address", async () => {
    const store = new MemoryStore();
    const batch = vi.spyOn(store, "hbatch");
    const hset = vi.spyOn(store, "hset");
    await collectUsage(send("demo-draw", "play", DRAW, { "x-vercel-ip-city": "Frisco", "x-vercel-ip-country-region": "TX" }), store, NOON, SITES);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(hset).not.toHaveBeenCalled();
    for (const k of await dump(store)) expect(JSON.stringify(await store.hgetall(k))).not.toContain("198.51.100.7");
  });

  const refused: [string, () => Request][] = [
    ["a wrong origin", () => send("demo-draw", "play", "https://evil.example")],
    ["a lookalike origin", () => send("demo-draw", "play", "https://draw.example.org.evil.example")],
    ["a plain-http origin", () => send("demo-draw", "play", "http://draw.example.org")],
    ["an origin with a path", () => send("demo-draw", "play", `${DRAW}/play`)],
    ["a missing origin", () => send("demo-draw", "play", null)],
    ["an unknown site", () => send("mystery-site", "play", DRAW)],
    ["a site with labels but no origins or accept list", () => send("demo-cards", "deal-start", DRAW)],
    ["an event not in the site's accept list", () => send("demo-draw", "sketch-turn", DRAW)],
    ["an event another site accepts", () => send("demo-draw", "quiz-start", DRAW)],
    ["a cross pair", () => send("demo-quiz", "quiz-start", DRAW)],
    ["the other cross pair", () => send("demo-draw", "play", QUIZ)],
    ["an inherited property as the site", () => send("constructor", "play", DRAW)],
    ["an oversized body", () => beacon(JSON.stringify({ site: "demo-draw", event: "play", pad: "x".repeat(300) }), { origin: DRAW })],
    ["bad JSON", () => beacon("{site: demo-draw", { origin: DRAW })],
    ["a JSON non-object", () => beacon('"demo-draw"', { origin: DRAW })],
    ["an empty body", () => beacon("", { origin: DRAW })],
  ];
  for (const [what, req] of refused) {
    it(`writes nothing for ${what}`, async () => {
      const store = new MemoryStore();
      await collectUsage(req(), store, NOON, SITES);
      expect(await store.scan("*")).toEqual([]);
    });
  }

  it("refuses a site that has labels but no origins, or origins but no accept list", async () => {
    const sites = parseUsageSites(JSON.stringify({
      "demo-quiz": { name: "Demo Quiz", events: { "quiz-start": "Quizzes" }, accept: ["quiz-start"] },
      "demo-draw": { name: "Demo Draw", origins: [DRAW] },
    }));
    const store = new MemoryStore();
    await collectUsage(send("demo-quiz", "quiz-start", QUIZ), store, NOON, sites);
    expect((await collectUsage(send("demo-draw", "play", DRAW), store, NOON, sites)).allowOrigin).toBe(DRAW);
    expect(await store.scan("*")).toEqual([]);
  });

  for (const raw of [undefined, "", "{nope", "[]", '{"demo-quiz":"x"}']) {
    it(`accepts nothing and makes no Redis call with USAGE_SITES ${JSON.stringify(raw ?? "unset")}`, async () => {
      vi.stubEnv("USAGE_SITES", raw);
      const store = new MemoryStore();
      const calls = [vi.spyOn(store, "hbatch"), vi.spyOn(store, "get"), vi.spyOn(store, "set"), vi.spyOn(store, "incr")];
      const r = await collectUsage(send("demo-quiz", "quiz-start", QUIZ), store, NOON);
      expect(r.allowOrigin).toBeNull();
      expect(corsOrigin(QUIZ)).toBeNull();
      for (const c of calls) expect(c).not.toHaveBeenCalled();
      expect(await store.scan("*")).toEqual([]);
    });
  }

  it("charges no rate limit for a request it refuses", async () => {
    const store = new MemoryStore();
    await collectUsage(send("demo-draw", "play", "https://evil.example"), store, NOON, SITES);
    expect(await store.scan("*")).toEqual([]);
  });

  it("names the origin back only when some site lists it", async () => {
    const store = new MemoryStore();
    expect((await collectUsage(send("demo-draw", "play", "https://evil.example"), store, NOON, SITES)).allowOrigin).toBeNull();
    expect((await collectUsage(send("demo-draw", "play", null), store, NOON, SITES)).allowOrigin).toBeNull();
    // A listed origin is named back even for a pair it can't send, so the browser sees the same answer.
    expect((await collectUsage(send("demo-draw", "play", QUIZ), store, NOON, SITES)).allowOrigin).toBe(QUIZ);
    expect(corsOrigin(DRAW_WWW, SITES)).toBe(DRAW_WWW);
    expect(corsOrigin(`${DRAW}/`, SITES)).toBeNull();
    expect(corsOrigin("https://evil.example", SITES)).toBeNull();
    expect(corsOrigin(null, SITES)).toBeNull();
  });

  it("stops writing after 60 from one address in an hour", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 65; i++) await collectUsage(send("demo-draw", "play", DRAW), store, NOON, SITES);
    expect((await store.hgetall("usage:demo-draw:2026-12-20"))["e:play"]).toBe("60");
    // Another address still gets through.
    await collectUsage(send("demo-draw", "play", DRAW, { "x-forwarded-for": "203.0.113.9" }), store, NOON, SITES);
    expect((await store.hgetall("usage:demo-draw:2026-12-20"))["e:play"]).toBe("61");
  });

  it("stops writing once the whole endpoint has taken 3,000 in a day", async () => {
    const store = new MemoryStore();
    await store.set("rl:usage:all", "3000");
    await collectUsage(send("demo-draw", "play", DRAW), store, NOON, SITES);
    expect(await dump(store)).toEqual([]);
  });

  it("swallows a write failure", async () => {
    const store = new MemoryStore();
    vi.spyOn(store, "hbatch").mockRejectedValue(new Error("redis down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await collectUsage(send("demo-draw", "play", DRAW), store, NOON, SITES);
      expect(r.allowOrigin).toBe(DRAW);
      expect(err).toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });
});

describe("MemoryStore batch hash writes", () => {
  it("does HSETNX, HSET, and HINCRBY in order", async () => {
    const m = new MemoryStore();
    await m.hbatch([
      { op: "hsetnx", key: "h", field: "a", value: "1" },
      { op: "hsetnx", key: "h", field: "a", value: "2" },
      { op: "hset", key: "h", field: "b", value: "x" },
      { op: "hincrby", key: "h", field: "c", by: 2 },
      { op: "hincrby", key: "h", field: "c", by: 3 },
    ]);
    expect(await m.hgetall("h")).toEqual({ a: "1", b: "x", c: "5" });
  });

  it("reads several hashes at once, a missing or non-hash key as empty", async () => {
    const m = new MemoryStore();
    await m.hset("h1", "f", "v");
    await m.set("s", "string");
    expect(await m.hgetallMany(["h1", "missing", "s"])).toEqual([{ f: "v" }, {}, {}]);
    expect(await m.hgetallMany([])).toEqual([]);
  });
});

describe("a stored time", () => {
  it("is a finite positive number no later than the last date JavaScript can hold", () => {
    expect(time("1")).toBe(1);
    expect(time(String(NOON))).toBe(NOON);
    expect(time("8640000000000000")).toBe(8.64e15);
    for (const v of ["8640000000000001", "1e300", "Infinity", "NaN", "0", "-5", "abc", "", undefined]) expect(time(v)).toBeNull();
  });

  it("never reaches the page as a date that can't be shown", () => {
    const d = parseUsageDay({ first: "1e300", last: "9e15" });
    expect(d.first).toBeNull();
    expect(d.last).toBeNull();
  });
});

describe("reading usage when the index can't be read", () => {
  it("returns no rows and says the index was unreadable, without throwing", async () => {
    const store = new MemoryStore();
    await store.hset(usageDayKey("demo-quiz", "2026-12-20"), "e:play", "3");
    vi.spyOn(store, "hgetall").mockRejectedValue(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const u = await readUsage(store, NOON);
      expect(u).toEqual({ rows: [], total: 0, more: false, recentSites: 0, unreadable: true });
      expect(err).toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });

  it("reads an index that isn't a hash of strings as empty", async () => {
    const store = new MemoryStore();
    vi.spyOn(store, "hgetall").mockResolvedValue(null as unknown as Record<string, string>);
    expect(await readUsage(store, NOON)).toMatchObject({ rows: [], total: 0 });
  });
});
