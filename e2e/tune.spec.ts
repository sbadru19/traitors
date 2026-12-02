import { expect, test, type Page } from "@playwright/test";
import { songCue } from "../lib/content";
import { listNames } from "../lib/engine";
import { MISSION_LINES, TUNE_CLOSE } from "../lib/script";
import { Game, NIGHT2 } from "./game";

type Row = { id: string; name: string; score: number };
type TuneHost = {
  status: "running" | "done"; song: number; total: number; cycle: number; cycles: number;
  up: { id: string; name: string }[]; rows: Row[]; shields: { id: string; name: string }[];
  result: { song: number; name: string | null; points: number; final: boolean } | null;
};

/**
 * Everything on the TV's stage sits above the narrator and inside the frame: nothing clipped, nothing
 * under the footer. Checked at 1080p and 720p.
 */
async function expectTvFits(tv: Page) {
  for (const size of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
    await tv.setViewportSize(size);
    // Font sizes follow the viewport; give layout a frame to settle.
    await tv.waitForTimeout(300);
    const m = await tv.evaluate(() => {
      const footer = document.querySelector("footer")!.getBoundingClientRect();
      const els = [...document.querySelectorAll("main > div section *")];
      const rects = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      return {
        bottom: Math.max(...rects.map((r) => r.bottom)),
        right: Math.max(...rects.map((r) => r.right)),
        left: Math.min(...rects.map((r) => r.left)),
        footerTop: footer.top,
        width: window.innerWidth,
      };
    });
    expect(m.bottom, `stage runs under the narrator at ${size.height}p`).toBeLessThanOrEqual(m.footerTop + 1);
    expect(m.right, `stage runs off the right edge at ${size.height}p`).toBeLessThanOrEqual(m.width);
    expect(m.left, `stage runs off the left edge at ${size.height}p`).toBeGreaterThanOrEqual(0);
  }
  await tv.setViewportSize({ width: 1920, height: 1080 });
}

/**
 * Name That Tune, the second night's third mission, through the real host, TV, and phones: the draw, a
 * scored song taken back with Undo last song, double points in the last cycle, a four-way tie for
 * first that takes four Shields, the Dagger to someone without one, and no screen but the holder's
 * phone learning who holds either.
 */
test("Name That Tune: the draw, an undo, double points, a four-way tie, and no leaks", async ({ browser, baseURL }) => {
  const game = await Game.open(browser, baseURL!, NIGHT2);
  const { host, tv } = game;
  const tune = async () => (await game.hostState()).tune as TuneHost;
  const rowOf = async (name: string) => (await tune()).rows.find((r) => r.name === name)!.score;
  const whoGotIt = host.getByRole("group", { name: "Who got it" });
  const nextSong = host.getByRole("button", { name: "Next song", exact: true });
  /**
   * Taps a result, checks the room sees who got it (TV and a phone), then taps Next song and waits
   * until the host is on the next song.
   */
  async function score(name: string | null) {
    const before = await tune();
    await whoGotIt.getByRole("button", { name: name ?? "Nobody", exact: true }).click();
    await expect.poll(async () => (await tune()).result?.song).toBe(before.song);
    const got = name ? `${name} got it` : "Nobody got it";
    await expect(tv.getByRole("status")).toHaveText(got);
    await expect(host.getByText(`${got}.`, { exact: true })).toBeVisible();
    await expect(host.getByText(`Up next: ${songCue(before.song)}`, { exact: true })).toBeVisible();
    if (name) await expect(game.guest(name).page.getByRole("heading", { name: "You got it" })).toBeVisible();
    await nextSong.click();
    await expect.poll(async () => (await tune()).result).toBeNull();
    expect((await tune()).song).toBe(before.song + 1);
  }
  try {
    await game.dealAndLook();
    await game.startGame();

    /* ---------- Before the start: the rules on the TV and in the host's script ---------- */
    await host.getByRole("button", { name: "Name That Tune", exact: true }).click();
    await expect(tv.getByRole("heading", { name: "Name That Tune" })).toBeVisible();
    await expect(tv.locator("main ol > li")).toHaveCount(4);
    await expect(tv.locator("main ol > li").last()).toHaveText("Last cycle counts double.");
    const script = host.locator('section[aria-live="polite"]');
    await expect(script).toContainText(MISSION_LINES.tune[1]);
    await expect(script).toContainText("Then tap Start Name That Tune.");
    await Promise.all(game.guests.map((g) => expect(g.page.getByText("Name That Tune is about to start. Eyes on the TV.")).toBeVisible()));
    // No timer for this mission: the 17 seconds are the host's call.
    await expect(host.getByText("TV timer")).toHaveCount(0);

    await host.getByRole("button", { name: "Start Name That Tune" }).click();
    let t = await tune();
    expect(t.status).toBe("running");
    // Twenty alive: each cycle is 3, 3, 3, 3, 4, 4. Four cycles, 24 songs.
    expect(t.total).toBe(24);

    /* ---------- Song 1: the TV, the host's cue, and every phone ---------- */
    const upNames = () => tv.getByRole("list", { name: "Up now" }).locator("li");
    await expect(upNames()).toHaveText(t.up.map((p) => p.name));
    await expect(tv.getByText("Song 1 of 24 · Cycle 1 of 4", { exact: true })).toBeVisible();
    await expect(host.getByText(songCue(0), { exact: true })).toBeVisible();
    expect(songCue(0)).toBe("Song 1: Mr. Brightside, The Killers");
    await Promise.all(
      game.guests.map(async (g) => {
        if (t.up.some((p) => p.name === g.name)) {
          await expect(g.page.getByRole("heading", { name: "You're up" })).toBeVisible();
        } else {
          await expect(g.page.getByRole("heading", { name: "Eyes on the TV" })).toBeVisible();
          await expect(g.page.getByText(`Up now: ${listNames(t.up.map((p) => p.name))}.`)).toBeVisible();
        }
        await expect(g.page.getByText("Your score: 0")).toBeVisible();
      }),
    );
    await expectTvFits(tv);

    /* ---------- A wrong tap, Undo last song, then the right one ---------- */
    const [x, y] = t.up.map((p) => p.name);
    await whoGotIt.getByRole("button", { name: y, exact: true }).click();
    await expect(tv.getByRole("status")).toHaveText(`${y} got it`);
    expect(await rowOf(y)).toBe(1);
    await expect(host.getByText(`Song 1: ${y}`, { exact: true })).toBeVisible();
    // Undo while the result is still on the TV puts the same three names back up.
    await host.getByRole("button", { name: "Undo last song", exact: true }).click();
    await expect.poll(async () => (await tune()).song).toBe(1);
    expect(await rowOf(y)).toBe(0);
    await score(x);
    expect(await rowOf(x)).toBe(1);
    await expect(game.guest(x).page.getByText("Your score: 1")).toBeVisible();
    await expect(tv.locator("main").getByText(x, { exact: true })).toBeVisible();

    // End is two taps: the first only arms it.
    const end = host.getByRole("button", { name: "End Name That Tune" });
    await end.click();
    await expect(host.getByRole("button", { name: "Tap again to end it and award" })).toBeVisible();
    await expect(host.getByRole("button", { name: "End Name That Tune" })).toBeVisible({ timeout: 8_000 });
    expect((await tune()).status).toBe("running");

    /* ---------- The rest of the draw: nobody until the last cycle, then four players take 2 each ---------- */
    const seen = new Map<string, number[]>();
    const record = (tt: TuneHost) => tt.up.forEach((p) => seen.set(p.name, [...(seen.get(p.name) ?? []), tt.cycle]));
    record(t);
    const topFour: string[] = [];
    for (let n = 2; n <= 24; n++) {
      t = await tune();
      expect(t.song).toBe(n);
      record(t);
      await expect(upNames()).toHaveText(t.up.map((p) => p.name));
      await expect(tv.getByText(`Song ${n} of 24 · Cycle ${t.cycle} of 4${t.cycle === 4 ? " · double points" : ""}`, { exact: true })).toBeVisible();
      await expect(host.getByText(songCue(n - 1), { exact: true })).toBeVisible();
      if (t.cycle === 4 && topFour.length < 4) {
        const who = t.up.map((p) => p.name).find((name) => name !== x)!;
        await score(who);
        topFour.push(who);
        expect(await rowOf(who), "a last-cycle song scores 2").toBe(2);
        if (topFour.length === 1) await expect(game.guest(who).page.getByText("Your score: 2")).toBeVisible();
      } else if (n < 24) await score(null);
      else {
        // The last song's result holds too; the awards go out on Show the final scores.
        await whoGotIt.getByRole("button", { name: "Nobody", exact: true }).click();
        await expect.poll(async () => (await tune()).result?.final).toBe(true);
        await expect(tv.getByRole("status")).toHaveText("Nobody got it");
        await expect(host.getByText("That was the last song. This awards the Shields and the Dagger.")).toBeVisible();
        await expectTvFits(tv);
        await host.getByRole("button", { name: "Show the final scores", exact: true }).click();
        await expect.poll(async () => (await tune()).status).toBe("done");
      }
    }

    // Every alive player was drawn exactly four times, once a cycle.
    expect([...seen.keys()].sort()).toEqual(game.alive().map((g) => g.name).sort());
    for (const [name, cycles] of seen) expect(cycles, name).toEqual([1, 2, 3, 4]);

    /* ---------- The awards: a four-way tie for first takes four Shields, the Dagger goes elsewhere ---------- */
    t = await tune();
    expect(t.rows.slice(0, 5).map((r) => r.score)).toEqual([2, 2, 2, 2, 1]);
    expect(t.shields.map((s) => s.name).sort()).toEqual([...topFour].sort());
    await game.expectBadges("Shield", topFour);
    const [dagger] = await game.expectBadges("Dagger", 1);
    expect(topFour).not.toContain(dagger);
    await expect(script).toContainText(TUNE_CLOSE);
    await expect(host.getByText(/^Name That Tune finished\. Shields went to /)).toBeVisible();
    // A holder's own phone says so, in the card that's only theirs.
    await expect(game.guest(topFour[0]).page.getByText("You hold a Shield.", { exact: false })).toBeVisible();
    await expect(game.guest(dagger).page.getByText("You hold the Dagger.", { exact: false })).toBeVisible();

    /* ---------- The final board on the TV, all twenty, in the frame ---------- */
    await expect(tv.getByText("Name That Tune · final scores")).toBeVisible();
    await expect(tv.locator("main ol > li")).toHaveCount(20);
    await expectTvFits(tv);

    /* ---------- Nobody else learns who holds a Shield or the Dagger ---------- */
    await game.expectTvClean();
    const tvBody = await (await game.tvCtx.request.get(`/api/tv/state?g=${game.slug}&v=-1`)).text();
    expect(tvBody).toContain('"tune"');
    expect(tvBody).not.toMatch(/"(shield|shields|dagger|tokens|issued)":/);
    for (const g of game.guests) {
      const body = await (await g.ctx.request.get("/api/me?v=-1")).text();
      const holdsShield = topFour.includes(g.name);
      const holdsDagger = g.name === dagger;
      expect(body).toContain('"kind":"tune"');
      expect(body.match(/"shield":true/g)?.length ?? 0, `${g.name}'s phone knows of a Shield`).toBe(holdsShield ? 1 : 0);
      expect(body.match(/"dagger":true/g)?.length ?? 0, `${g.name}'s phone knows of the Dagger`).toBe(holdsDagger ? 1 : 0);
      expect(body).not.toContain('"shields"');
    }

    await game.next("Go to the Round Table");
    await expect(tv.locator('ol[aria-label="Players"] > li')).toHaveCount(20);
  } finally {
    await game.close();
  }
});
