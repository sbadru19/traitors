/**
 * Drives a whole room through the real pages: one host context, one TV context, and one context per
 * guest. Nothing here calls the game API except reading /api/host/state for assertions.
 */
import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { EULOGIES, SENDOFFS } from "../lib/script";


/** Twenty guests, a full living room. */
export const NAMES = Array.from({ length: 20 }, (_, i) => `Guest ${i + 1}`);

const PHONE = { width: 390, height: 844 };
const HOST = { width: 430, height: 932 };
const TV = { width: 1920, height: 1080 };
/** The seal opens after 0.8 s and night lock-ins confirm after 1.2 s; hold a little past each. */
const SEAL_HOLD_MS = 1000;
const LOCK_HOLD_MS = 1500;

export type Role = "faithful" | "traitor";
export interface Guest {
  name: string;
  code: string;
  link: string;
  ctx: BrowserContext;
  page: Page;
  role: Role | null;
}

type Settings = {
  traitors: number; murders: number; banishments: number; endgameAt: number; rounds: number;
  missions?: string[]; sideMissions?: string[]; triviaCategories?: string[]; title?: string;
};
/** A full room's settings, set explicitly so the suite mirrors a real night. */
export const DEFAULTS: Settings = { traitors: 5, murders: 2, banishments: 2, endgameAt: 6, rounds: 3 };
/** The second night's content: Heads Up and Name That Tune, the high five and the errand. */
export const NIGHT2: Partial<Settings> = { missions: ["trivia", "headsup", "tune"], sideMissions: ["highfive", "errand"] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const exact = (s: string) => new RegExp(`^${escape(s)}$`);

/** Whichever eulogy or send-off the game reads for this name: one of the list, by the game's place in it. */
export const anyEulogy = (name: string) => new RegExp(EULOGIES.map((line) => escape(line(name))).join("|"));
export const anySendoff = (name: string) => new RegExp(SENDOFFS.map((line) => escape(line(name))).join("|"));

/** Long sentences from every eulogy and send-off. None may ever reach the TV or a phone. */
export const DOSSIER_SENTENCES = NAMES.flatMap((n) => [...EULOGIES, ...SENDOFFS].map((line) => line(n)))
  .flatMap((t) => t.split(/(?<=[.!?])\s+/))
  .filter((s) => s.length >= 25);

/** The body's markup without scripts, styles, image data, or (optionally) some subtrees. */
export async function markup(page: Page, drop = ""): Promise<{ html: string; text: string }> {
  return page.evaluate((drop) => {
    const c = document.body.cloneNode(true) as HTMLElement;
    c.querySelectorAll(`script,style,noscript,template,link${drop ? "," + drop : ""}`).forEach((n) => n.remove());
    c.querySelectorAll("img").forEach((i) => i.removeAttribute("src"));
    return { html: c.outerHTML, text: c.textContent ?? "" };
  }, drop);
}

export class Game {
  host!: Page;
  tv!: Page;
  tvCtx!: BrowserContext;
  guests: Guest[] = [];
  /** Names of guests who are out (banished or murdered and revealed). */
  out = new Set<string>();
  private contexts: BrowserContext[] = [];

  private constructor(
    private browser: Browser,
    private baseURL: string,
    /** Where the phones open. The rehearsal keeps them headless while the host and TV are on screen. */
    private phones: Browser = browser,
  ) {}

  /** The game's slug and host PIN, from the one request that created it. */
  slug = "";
  pin = "";

  /** A fresh game with 20 guests signed in, the TV on the lobby, and roles not yet dealt. */
  static async open(browser: Browser, baseURL: string, settings: Partial<Settings> = {}) {
    const g = new Game(browser, baseURL);
    await g.openHost(settings);
    await g.openTv();
    await g.joinAll();
    return g;
  }

  /**
   * The rehearsal on the real site: the same flow, with the host and TV in windows on screen so a
   * person can watch, and the phones headless. Nobody signs in by hand: the script creates the
   * game and opens its links.
   */
  static async openRehearsal(hostBrowser: Browser, phoneBrowser: Browser, baseURL: string) {
    const g = new Game(hostBrowser, baseURL, phoneBrowser);
    await g.openHost({}, `rehearsal-${Date.now().toString(36)}`);
    await g.openTv();
    await g.joinAll();
    return g;
  }

  async close() {
    await Promise.all(this.contexts.map((c) => c.close().catch(() => {})));
  }

  async newContext(viewport: { width: number; height: number }, browser = this.browser) {
    const c = await browser.newContext({ baseURL: this.baseURL, viewport });
    this.contexts.push(c);
    return c;
  }

  /* ---------------- host ---------------- */

  /**
   * Creates the game the way the wizard's last step does, from the host context, so that context
   * holds the host session; then opens the host screen. Every spec gets its own slug.
   */
  async openHost(settings: Partial<Settings> = {}, slug = `e2e-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`) {
    const ctx = await this.newContext(HOST);
    this.host = await ctx.newPage();
    // A page on the origin first, so the create request is same-origin and its cookie lands.
    await this.host.goto("/new");
    const r = await ctx.request.post("/api/games", {
      data: { slug, hostName: "E2E Host", names: NAMES, settings: { ...DEFAULTS, ...settings } },
      headers: { origin: this.baseURL },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const made = (await r.json()) as { id: string; pin: string };
    this.slug = made.id;
    this.pin = made.pin;
    await this.host.goto(`/${this.slug}/host`);
    await expect(this.host.getByRole("heading", { name: "Codes" })).toBeVisible();
    const v = await this.hostState();
    for (const [k, want] of Object.entries({ ...DEFAULTS, ...settings })) expect(v.settings[k], `setting ${k}`).toEqual(want);
  }

  /** What the host's own poll returns. Only for assertions the DOM can't make. */
  async hostState() {
    const r = await this.host.context().request.get("/api/host/state?v=-1");
    expect(r.ok()).toBe(true);
    return (await r.json()).view;
  }

  /** The running Trivia Sprint's questions, answers included, from the host's own poll. Waits for the start to land. */
  async triviaQuestions(): Promise<{ id: string; q: string; answers: string[]; correct: number }[]> {
    await expect.poll(async () => (await this.hostState()).trivia?.status ?? null, { timeout: 15_000 }).toBe("question");
    return (await this.hostState()).trivia.questions;
  }

  /** Clicks the host's main bar button, waiting until it carries this label. */
  async next(label: string | RegExp) {
    await this.host.getByRole("button", { name: typeof label === "string" ? exact(label) : label }).click();
  }

  /** Opens one of the host's fold-away panels (Safety, Guest codes) if it isn't open already. */
  async openPanel(summary: string | RegExp) {
    const d = this.host.locator("details", { has: this.host.locator("summary", { hasText: summary }) });
    if (!(await d.evaluate((e) => (e as HTMLDetailsElement).open))) await d.locator("summary").click();
  }

  /** Safety, Close the game: every key for it goes and the host lands on the front door. */
  async closeGame() {
    await this.openPanel("Safety");
    await this.host.locator('input[name="close"]').fill("CLOSE");
    await this.host.getByRole("button", { name: "Close the game" }).click();
    await expect(this.host).toHaveURL(/\/$/);
  }

  /** Every guest's code and link, read off the host's Codes panel. */
  async readCodes(): Promise<{ name: string; code: string; link: string }[]> {
    await expect(this.host.getByText(/Tap to join: http/).first()).toBeAttached();
    return this.host.evaluate(() =>
      [...document.querySelectorAll("li")].flatMap((li) => {
        const m = (li.textContent ?? "").match(/Your Traitors code is ([A-Z0-9]{5})\. Tap to join: (\S+\/j\/[A-Z0-9]{5})/);
        const name = li.querySelector("strong")?.textContent;
        return m && name ? [{ name, code: m[1], link: m[2] }] : [];
      }),
    );
  }

  /* ---------------- TV ---------------- */

  /** The TV needs no sign-in: it opens the game's TV page by address. */
  async openTv() {
    this.tvCtx = await this.newContext(TV);
    this.tv = await this.tvCtx.newPage();
    await this.tv.goto(`/${this.slug}/tv`);
    await expect(this.tv.getByRole("img", { name: "QR code to join the game" })).toBeVisible();
    await expect(this.tv.getByText(/^\d+ of \d+ in$/)).toHaveText(`0 of ${NAMES.length} in`);
  }

  /** The TV's visible stage plus narrator line. */
  tvMain() {
    return this.tv.locator("main");
  }

  /* ---------------- guests ---------------- */

  private async joinAll() {
    const codes = await this.readCodes();
    expect(codes.map((c) => c.name).sort()).toEqual([...NAMES].sort());
    this.guests = await Promise.all(
      NAMES.map(async (name) => {
        const { code, link } = codes.find((c) => c.name === name)!;
        const ctx = await this.newContext(PHONE, this.phones);
        const page = await ctx.newPage();
        await page.goto(link);
        await expect(page).toHaveURL(/\/play$/);
        await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
        return { name, code, link, ctx, page, role: null } satisfies Guest;
      }),
    );
    await expect(this.tv.getByText(/^\d+ of \d+ in$/)).toHaveText(`${NAMES.length} of ${NAMES.length} in`);
  }

  guest(name: string) {
    const g = this.guests.find((x) => x.name === name);
    if (!g) throw new Error(`No guest ${name}`);
    return g;
  }
  alive() {
    return this.guests.filter((g) => !this.out.has(g.name));
  }
  traitors() {
    return this.guests.filter((g) => g.role === "traitor");
  }
  faithful() {
    return this.guests.filter((g) => g.role === "faithful");
  }

  /** Deals, then every guest holds their seal until the role shows. Nobody taps "I've seen it". */
  async dealAndLook() {
    await this.next(`Deal roles (${NAMES.length} of ${NAMES.length} in)`);
    await expect(this.tvMain()).toContainText("Check your phone. Hold the seal.");
    await Promise.all(this.guests.map(async (g) => (g.role = await holdSeal(g))));
    await expect(this.tv.getByText(/^\d+ of \d+ have looked$/)).toHaveText(`${NAMES.length} of ${NAMES.length} have looked`);
    expect(this.traitors()).toHaveLength((await this.hostState()).settings.traitors);
  }

  async startGame() {
    await this.next(`Start the game (${NAMES.length} of ${NAMES.length} have looked)`);
    // The welcome comes first: the TV walks the room through the night, every phone waits alike.
    await expect(this.tv.getByRole("heading", { name: "Welcome to Traitors" })).toBeVisible();
    await expect(this.tvMain()).toContainText("Fire of Truth");
    await Promise.all(this.guests.map((g) => expect(g.page.getByRole("heading", { name: "Welcome", exact: true })).toBeVisible()));
    await this.next("Begin round 1");
    await expect(this.tv.getByText(/^Round 1 · Mission$/)).toBeVisible();
  }

  /* ---------------- round table ---------------- */

  /**
   * Each [voter, target] pair taps a card. Waits first for a fresh ballot (no vote yet, the right
   * number of cards), so a phone still showing the last ballot can't vote on it.
   */
  async castVotes(pairs: [Guest, Guest][], heading = "Cast your vote", cards?: number) {
    const n = cards ?? this.alive().length - 1;
    await Promise.all(
      pairs.map(async ([voter, target]) => {
        const p = voter.page;
        await expect(p.getByRole("heading", { name: heading })).toBeVisible();
        await expect(p.getByText("No vote yet.")).toBeVisible();
        const grid = p.getByRole("group", { name: "Vote" });
        await expect(grid.getByRole("button")).toHaveCount(n);
        await grid.getByRole("button", { name: target.name, exact: true }).click();
        await expect(p.getByText("Locked in", { exact: true })).toBeVisible();
      }),
    );
  }

  /** Closes voting once the host has every vote, then waits for the TV's empty slates. */
  async closeVoting(voted: number, voters: number) {
    await expect(this.tv.getByText(/^\d+ of \d+ have voted$/)).toHaveText(`${voted} of ${voters} have voted`);
    await this.next(`Close voting (${voted} of ${voters})`);
    await expect(this.tv.getByText(/^The votes · \d+ of \d+$/)).toHaveText(`The votes · 0 of ${voted}`);
  }

  async revealAll(total: number) {
    await this.host.getByRole("button", { name: `Reveal all ${total} at once` }).click();
    await expect(this.tv.getByText(/^The votes · \d+ of \d+$/)).toHaveText(`The votes · ${total} of ${total}`);
  }

  /** Banishes `target` after the votes are all shown, reveals their allegiance, and moves on. */
  async banishAndReveal(target: Guest, round: number) {
    await this.next("Banish");
    await this.ceremony(target, round);
  }

  /** The banished player's name is on the TV: reveal their allegiance, then Continue. */
  async ceremony(target: Guest, round: number) {
    await expect(this.tv.getByRole("heading", { name: target.name, exact: true })).toBeVisible();
    await this.next("Reveal allegiance");
    const word = target.role === "traitor" ? "Traitor" : "Faithful";
    await expect(this.tvMain().getByText(word, { exact: true })).toBeVisible();
    this.out.add(target.name);
    await expect(target.page.getByRole("heading", { name: `You were banished in round ${round}.` })).toBeVisible();
    await this.next("Continue");
  }

  /**
   * Breakfast, one murder per tap. After each tap the victim just named is on the TV and their phone
   * is a ghost; every victim still to come is on no screen yet. Returns the victims in reveal order.
   */
  async revealMurders(victims: Guest[], round: number) {
    const ordinals = ["first", "second", "third", "fourth"];
    const order: Guest[] = [];
    for (let i = 0; i < victims.length; i++) {
      await this.next(victims.length === 1 ? "Reveal the murder on the TV" : `Reveal the ${ordinals[i]} murder on the TV`);
      await expect(this.tv.getByText("Murdered in the night")).toBeVisible();
      await expect(this.tv.locator("main ul li")).toHaveCount(i + 1);
      const ids = ((await this.hostState()).breakfast as { result: { murdered: string[] } }).result.murdered;
      const players = (await this.hostState()).players as { id: string; name: string }[];
      const v = this.guest(players.find((p) => p.id === ids[i])!.name);
      expect(victims).toContain(v);
      order.push(v);
      await expect(this.tv.locator("main ul li", { hasText: exact(v.name) })).toBeVisible();
      this.out.add(v.name);
      await expect(v.page.getByRole("heading", { name: `You were murdered in round ${round}.` })).toBeVisible();
      for (const later of victims.filter((x) => !order.includes(x))) {
        await expect(this.tvMain()).not.toContainText(later.name);
        await expect(later.page.getByRole("heading", { name: "Breakfast" })).toBeVisible();
      }
    }
    return order;
  }

  /**
   * One vote, two out: `a` gets one more vote than `b`, nobody else gets any. Then both ceremonies,
   * `a` first.
   */
  async banishTwoByVote(a: Guest, b: Guest, round: number) {
    const rest = this.alive().filter((g) => g !== a && g !== b);
    // One more than half, so `a` always leads and the ceremony order is fixed.
    const half = Math.floor(rest.length / 2) + 1;
    const pairs: [Guest, Guest][] = [...rest.map((g, i) => [g, i < half ? a : b] as [Guest, Guest]), [a, b], [b, a]];
    await this.castVotes(pairs);
    await this.closeVoting(pairs.length, this.alive().length);
    await this.revealAll(pairs.length);
    await this.banishAndReveal(a, round);
    await this.ceremony(b, round);
  }

  /** One full banishment: every alive guest but the target votes for them, the target abstains. */
  async banishByVote(target: Guest, round: number) {
    const voters = this.alive().filter((g) => g !== target);
    await this.castVotes(voters.map((v) => [v, target]));
    await this.closeVoting(voters.length, this.alive().length);
    await this.revealAll(voters.length);
    await this.banishAndReveal(target, round);
  }

  /* ---------------- night ---------------- */

  /**
   * Every alive guest locks in with the hold: Traitors pick `victims`, Faithful pick `suspect`
   * (or someone else, if they are the suspect).
   */
  async nightLockIns(victims: Guest[], suspect: Guest) {
    const alive = this.alive();
    await expect(this.tv.getByText(/^\d+ of \d+ locked in$/)).toHaveText(`0 of ${alive.length} locked in`);
    await Promise.all(
      alive.map((g) => {
        if (g.role === "traitor") return lockIn(g, victims);
        const pick = suspect === g ? alive.find((x) => x !== g && x.role === "traitor")! : suspect;
        return lockIn(g, [pick]);
      }),
    );
    await expect(this.tv.getByText(/^\d+ of \d+ locked in$/)).toHaveText(`${alive.length} of ${alive.length} locked in`);
  }

  /** Names of guests whose phone shows the badge ("Shield" or "Dagger"). */
  async badgePhones(badge: "Shield" | "Dagger", guests = this.guests) {
    const counts = await Promise.all(guests.map((g) => g.page.getByText(badge, { exact: true }).count()));
    return guests.filter((_, i) => counts[i] > 0).map((g) => g.name);
  }

  /** Waits until exactly these guests' phones (or this many) show the badge, so every phone has polled. */
  async expectBadges(badge: "Shield" | "Dagger", want: string[] | number) {
    const poll = expect.poll(async () => (typeof want === "number" ? (await this.badgePhones(badge)).length : (await this.badgePhones(badge)).sort()), {
      timeout: 15_000,
    });
    await poll.toEqual(typeof want === "number" ? want : [...want].sort());
    return this.badgePhones(badge);
  }

  /* ---------------- leak checks ---------------- */

  /** No code, no dossier sentence, no host script, and (unless allowed) no Dagger on the TV. */
  async expectTvClean({ dagger = false } = {}) {
    const { html, text } = await markup(this.tv);
    for (const g of this.guests) expect(html, `TV shows ${g.name}'s code`).not.toContain(g.code);
    for (const s of DOSSIER_SENTENCES) expect(text, "TV shows a dossier line").not.toContain(s);
    expect(html.toLowerCase(), "TV markup mentions the script").not.toContain("script");
    if (!dagger) expect(text, "TV mentions the Dagger").not.toContain("Dagger");
  }

  /** No alive Faithful phone shows the word Traitor anywhere but inside its own held seal. */
  async expectFaithfulPhonesClean() {
    const faithful = this.alive().filter((g) => g.role === "faithful");
    expect(faithful.length).toBeGreaterThan(0);
    for (const g of faithful) {
      const { html } = await markup(g.page, '[role="status"][aria-live="assertive"]');
      expect(html, `${g.name}'s phone says Traitor`).not.toContain("Traitor");
      const { text } = await markup(g.page);
      for (const s of DOSSIER_SENTENCES) expect(text, `${g.name}'s phone shows a dossier line`).not.toContain(s);
    }
  }
}

/* ---------------- page helpers ---------------- */

/** Press and hold the wax seal until the role card shows, read it, let go. */
export async function holdSeal(g: Guest): Promise<Role> {
  const p = g.page;
  const seal = p.getByRole("button", { name: "Hold to see your role" });
  const card = p.locator('[role="status"][aria-live="assertive"]');
  await expect(card).toHaveCount(0);
  await seal.hover();
  await p.mouse.down();
  await expect(card).toBeVisible({ timeout: 3000 });
  const text = (await card.textContent()) ?? "";
  await p.waitForTimeout(Math.max(0, SEAL_HOLD_MS - 800));
  await p.mouse.up();
  await expect(card).toHaveCount(0);
  expect(text).toContain(`${g.name}, you are`);
  return /A Traitor/.test(text) ? "traitor" : "faithful";
}

/** Press and hold a hold-to-confirm button for its full 1.2 s. */
export async function hold(p: Page, button: Locator) {
  await expect(button).toBeEnabled();
  await button.hover();
  await p.mouse.down();
  await p.waitForTimeout(LOCK_HOLD_MS);
  await p.mouse.up();
}

/** Picks names on the night grid and holds "Lock in" until it stamps. */
export async function lockIn(g: Guest, picks: Guest[]) {
  const p = g.page;
  const grid = p.getByRole("group", { name: "Players" });
  await expect(grid).toBeVisible();
  for (const x of picks) await grid.getByRole("button", { name: x.name, exact: true }).click();
  await hold(p, p.getByRole("button", { name: /Lock in|Change my pick/ }));
  await expect(p.getByText("Locked in", { exact: true })).toBeVisible();
}

/** The Notes panel with every bit of text removed: what's left is structure, classes, and attributes. */
export function notesSkeleton(p: Page) {
  return p.evaluate(() => {
    const sec = document.querySelector('section[aria-label="Notes"]');
    if (!sec) return null;
    const c = sec.cloneNode(true) as HTMLElement;
    const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    texts.forEach((t) => (t.textContent = ""));
    return c.outerHTML;
  });
}

export async function writeNote(g: Guest, text: string) {
  const p = g.page;
  await p.locator('input[name="note"]').fill(text);
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.locator('section[aria-label="Notes"]')).toContainText(text);
}
