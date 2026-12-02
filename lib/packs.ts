/**
 * The game's content, by its settings: which missions are on offer, which side mission each round
 * carries, and the relay (Charades or Heads Up) words. Every content lookup goes through here.
 */
import { CHARADES_TITLES, charadesRules } from "./charades";
import { ALL_MISSIONS, DEFAULT_MISSIONS, sideMissionDef, type Mission, type SideMission } from "./content";
import { HEADSUP_WORDS, headsUpRules } from "./headsup";
import type { Settings } from "./types";

type Content = Pick<Settings, "missions" | "sideMissions" | "watcher">;

/** The missions this game offers, in the host's order. An empty or unknown list falls back to the defaults. */
export function missionsFor(settings: Content): Mission[] {
  const ids = (settings.missions ?? []).filter((id) => ALL_MISSIONS.some((m) => m.id === id));
  const list = ids.length ? ids : DEFAULT_MISSIONS;
  return list.map((id) => ALL_MISSIONS.find((m) => m.id === id)!);
}

/** Every side mission this game plays, built for its rounds and its watcher. Round 1 never has one. */
export function sideMissionsFor(settings: Content): SideMission[] {
  const out: SideMission[] = [];
  (settings.sideMissions ?? []).forEach((id, i) => {
    const def = sideMissionDef(id);
    if (def) out.push(def.build(i + 2, settings.watcher ?? ""));
  });
  return out;
}

export const sideMissionFor = (settings: Content, round: number): SideMission | null =>
  sideMissionsFor(settings).find((m) => m.round === round) ?? null;

/**
 * The relay's words: the Charades Relay and Heads Up run on one engine and differ only in the deck,
 * the rules, and what every screen calls them.
 */
export interface Relay {
  id: "charades" | "headsup";
  /** "Charades Relay" or "Heads Up": the TV's eyebrow. */
  name: string;
  /** "Charades" or "Heads Up": buttons, stage labels, and phones. */
  short: string;
  /** How a sentence refers to it: "the Charades Relay", "Heads Up". */
  the: string;
  /** What's on the TV: "title" or "word". */
  unit: string;
  deck: readonly string[];
  rules: (seconds?: number) => string[];
}

const CHARADES_RELAY: Relay = {
  id: "charades", name: "Charades Relay", short: "Charades", the: "the Charades Relay", unit: "title", deck: CHARADES_TITLES, rules: charadesRules,
};
const HEADSUP_RELAY: Relay = {
  id: "headsup", name: "Heads Up", short: "Heads Up", the: "Heads Up", unit: "word", deck: HEADSUP_WORDS, rules: headsUpRules,
};

/** The relay by its mission id (or a relay state's `mission`). Anything else is the Charades Relay. */
export const relayFor = (id: string | null | undefined): Relay => (id === "headsup" ? HEADSUP_RELAY : CHARADES_RELAY);
export const isRelay = (id: string | null | undefined) => id === "charades" || id === "headsup";

/** Sentence case for the start of a sentence: "The Charades Relay", "Heads Up". */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
