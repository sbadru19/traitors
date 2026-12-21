import { z } from "zod";
import { GameError } from "./engine";

const id = z.string().min(1).max(32);
const names = z.array(z.string().max(60)).max(40);
const ids = z.array(z.string().max(32)).max(40);

/** Every setting a host may change, each optional. The engine clamps and checks the values. */
export const settingsSchema = z.object({
  traitors: z.number().optional(), murders: z.number().optional(), endgameAt: z.number().optional(),
  discussion: z.number().optional(), recruitment: z.boolean().optional(), banishments: z.number().optional(),
  rounds: z.number().optional(),
  missions: ids.optional(), sideMissions: ids.optional(), watcher: z.string().max(60).optional(),
  triviaCategories: ids.optional(), title: z.string().max(80).optional(), playlistUrl: z.string().max(300).optional(),
  selfJoin: z.boolean().optional(),
});

export const hostActionSchema = z.discriminatedUnion("type", [
  /** Start over: a fresh game under the same slug, keys, and settings, with new codes for these names. */
  z.object({ type: z.literal("game.new"), names }),
  /** Close the game for good: every key for it is deleted and its slug is free again. */
  z.object({ type: z.literal("game.end") }),
  z.object({ type: z.literal("roster.set"), names }),
  z.object({ type: z.literal("roster.add"), name: z.string().max(60) }),
  z.object({ type: z.literal("roster.rename"), pid: id, name: z.string().max(60) }),
  z.object({ type: z.literal("player.regenerateCode"), pid: id }),
  z.object({ type: z.literal("pin.set"), pin: z.string().max(20) }),
  z.object({ type: z.literal("player.signOut"), pid: id }),
  z.object({ type: z.literal("player.restore"), pid: id }),
  z.object({ type: z.literal("settings.set"), settings: settingsSchema }),
  z.object({ type: z.literal("deal") }),
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("begin") }),
  z.object({ type: z.literal("mission.pick"), id }),
  z.object({ type: z.literal("token.give"), kind: z.enum(["shield", "dagger"]), pid: id }),
  z.object({ type: z.literal("token.take"), kind: z.enum(["shield", "dagger"]), pid: id }),
  z.object({ type: z.literal("teams.deal"), count: z.number().int().min(2).max(8).optional() }),
  z.object({ type: z.literal("mission.rank"), first: z.string().min(1).max(20), second: z.string().min(1).max(20) }),
  z.object({ type: z.literal("trivia.start") }),
  z.object({ type: z.literal("trivia.next") }),
  z.object({ type: z.literal("trivia.advance") }),
  z.object({ type: z.literal("trivia.finish") }),
  z.object({ type: z.literal("tune.start") }),
  z.object({ type: z.literal("tune.score"), pid: id.nullable() }),
  z.object({ type: z.literal("tune.next") }),
  z.object({ type: z.literal("tune.undo") }),
  z.object({ type: z.literal("tune.end") }),
  z.object({ type: z.literal("sticker.murder"), pid: id }),
  z.object({ type: z.literal("charades.start"), seconds: z.union([z.literal(60), z.literal(90), z.literal(120)]).optional() }),
  z.object({ type: z.literal("charades.begin") }),
  z.object({ type: z.literal("charades.go") }),
  z.object({ type: z.literal("charades.pause") }),
  z.object({ type: z.literal("charades.resume") }),
  z.object({ type: z.literal("charades.got") }),
  z.object({ type: z.literal("charades.pass") }),
  z.object({ type: z.literal("charades.endTurn") }),
  z.object({ type: z.literal("charades.nextTeam") }),
  z.object({ type: z.literal("charades.finish") }),
  z.object({ type: z.literal("game.rematch") }),
  z.object({ type: z.literal("timer.set"), seconds: z.number().int().min(0).max(3600) }),
  z.object({ type: z.literal("timer.toggle") }),
  z.object({ type: z.literal("goto.roundtable") }),
  z.object({ type: z.literal("rt.openVoting") }),
  z.object({ type: z.literal("rt.closeVoting"), force: z.boolean().optional() }),
  z.object({ type: z.literal("rt.revealNext") }),
  z.object({ type: z.literal("rt.revealAll") }),
  z.object({ type: z.literal("rt.banish") }),
  z.object({ type: z.literal("rt.drawLots") }),
  z.object({ type: z.literal("rt.revealRole") }),
  z.object({ type: z.literal("rt.continue") }),
  z.object({ type: z.literal("night.seal"), force: z.boolean().optional() }),
  z.object({ type: z.literal("breakfast.reveal") }),
  z.object({ type: z.literal("breakfast.continue") }),
  z.object({ type: z.literal("fire.verdict"), force: z.boolean().optional(), absentCountAs: z.enum(["end", "banish"]).optional() }),
  z.object({ type: z.literal("undo") }),
]);

export const playerActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("seen") }),
  z.object({ type: z.literal("night"), mode: z.enum(["murder", "recruit", "suspect"]), picks: z.array(id).max(5), note: z.string().max(1000).optional() }),
  z.object({ type: z.literal("offer"), accept: z.boolean() }),
  z.object({ type: z.literal("vote"), target: id }),
  z.object({ type: z.literal("fire"), choice: z.enum(["end", "banish"]) }),
  z.object({ type: z.literal("note"), text: z.string().max(1000) }),
  z.object({ type: z.literal("ghost"), picks: z.array(id).max(10) }),
  z.object({ type: z.literal("trivia.answer"), qid: z.string().min(1).max(16), choice: z.number().int().min(0).max(3) }),
]);

/** Fields sent alongside any host action. `expectV` is the `rev` of the host view the tap came from. */
export const hostEnvelopeSchema = z.object({ expectV: z.string().max(64).optional() });

/** POST /api/games: the setup wizard's one request. */
export const createGameSchema = z.object({
  slug: z.string().max(60),
  /** Who is hosting, for the site's own game log. No guest or TV ever sees it. */
  hostName: z.string().trim().min(1).max(40),
  names,
  settings: settingsSchema.optional(),
});

/** What a create request with no host name hears: most likely a wizard tab opened before the name box existed. */
export const HOST_NAME_MISSING = "Add your name to create the game. If you don't see a box for it, reload this page.";

/** A create request, with a missing or empty host name answered plainly instead of as a malformed request. */
export function parseCreateGame(body: unknown) {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const { hostName } = body as { hostName?: unknown };
    if (hostName === undefined || (typeof hostName === "string" && !hostName.trim())) throw new GameError(HOST_NAME_MISSING);
  }
  return createGameSchema.parse(body);
}

/** POST /api/host/login: the game's address and its host PIN. */
export const loginSchema = z.object({ game: z.string().max(60), pin: z.string().max(20) });

/** POST /api/register: a guest signing up at a game's door by name. */
export const registerSchema = z.object({ game: z.string().max(60), name: z.string().max(60) });
