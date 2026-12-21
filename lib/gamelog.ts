import { SLUG_RE } from "./engine";
import type { GameState } from "./types";

/**
 * The site's permanent record of every game run: one hash, no expiry, one field per run. The
 * database is shared with other apps, so the key carries the app's prefix.
 */
export const GAMELOG_KEY = "traitors:gamelog";

/** One game run, as the log stores it. Never a guest's name: only how many there were. */
export interface GameLogRecord {
  slug: string;
  title: string;
  host: string;
  /** Server ms; 0 for a game saved before games recorded it. */
  createdAt: number;
  joinMode: "signin" | "names";
  /** The most players the game has had at once. */
  players: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** The last host action; null for a game the catch-up logged, until its host next acts. */
  lastActiveAt: number | null;
  /** When the host closed the game or started it over. */
  closedAt: number | null;
}

export type GameLogStatus = "Live" | "Ended" | "Expired";
export type GameLogRow = GameLogRecord & { status: GameLogStatus };

/** The most runs the log page lists, newest first. */
export const GAMELOG_SHOWN = 500;

/** What the log page shows: the latest runs, and a summary counted over every run. */
export interface GameLogView {
  rows: GameLogRow[];
  /** Every run in the log; more than the rows when the page stops at its cap. */
  total: number;
  /** Runs created in the last 30 days. */
  recent: number;
  /** Distinct host names, ignoring case. */
  hosts: number;
}

/** A run is its slug and its creation time: a host-screen reset under the same slug is a new run. */
export const logField = (g: GameState) => `${g.id}:${g.createdAt ?? 0}`;

/** The most players this run has had, counting the ones on the list now. */
export const peakOf = (g: GameState) => Math.max(g.peakPlayers ?? 0, g.players.length);

/**
 * Notes the log's milestones on the state itself, so the record can be written from the state
 * alone, in one write and no read: the peak headcount, the first time the game left the lobby, the
 * first time it reached its end ("over", the only final phase).
 */
export function stampRun(g: GameState, now: number) {
  g.peakPlayers = peakOf(g);
  if (g.phase !== "lobby" && g.startedAt === undefined) g.startedAt = now;
  if (g.phase === "over" && g.finishedAt === undefined) g.finishedAt = now;
}

/** `now` is null only for the catch-up, which can't know when the host last acted. */
export function logRecord(g: GameState, now: number | null, closedAt: number | null = null): GameLogRecord {
  return {
    slug: g.id,
    title: g.settings.title ?? "",
    host: g.hostName ?? "",
    createdAt: g.createdAt ?? 0,
    joinMode: g.settings.selfJoin ? "signin" : "names",
    players: peakOf(g),
    startedAt: g.startedAt ?? null,
    finishedAt: g.finishedAt ?? null,
    lastActiveAt: now,
    closedAt,
  };
}

/** The last time a JavaScript Date can hold. */
const MAX_TIME = 8.64e15;
const timeOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_TIME ? v : null);
/** A missing text field reads as empty; undefined for one that is there but isn't text. */
const textOrEmpty = (v: unknown) => (v === undefined ? "" : typeof v === "string" ? v : undefined);

/**
 * A stored record, or null for anything that isn't one. The database is shared with other apps, so
 * every field is checked and only the known ones are kept.
 */
export function parseRecord(raw: string): GameLogRecord | null {
  let r: unknown;
  try {
    r = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const o = r as Record<string, unknown>;
  const title = textOrEmpty(o.title);
  const host = textOrEmpty(o.host);
  const createdAt = timeOrNull(o.createdAt);
  if (typeof o.slug !== "string" || !SLUG_RE.test(o.slug) || title === undefined || host === undefined || createdAt === null) return null;
  if (o.joinMode !== "signin" && o.joinMode !== "names") return null;
  return {
    slug: o.slug,
    title,
    host,
    createdAt,
    joinMode: o.joinMode,
    players: Number.isSafeInteger(o.players) && (o.players as number) >= 0 ? (o.players as number) : 0,
    startedAt: timeOrNull(o.startedAt),
    finishedAt: timeOrNull(o.finishedAt),
    lastActiveAt: timeOrNull(o.lastActiveAt),
    closedAt: timeOrNull(o.closedAt),
  };
}

/** The host's name as stored: compatibility forms folded, control and format characters dropped, spaces collapsed, 40 at most. */
export const cleanHostName = (raw: string) =>
  String(raw).normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);
