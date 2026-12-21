import { ipBucket } from "./http";
import { Service } from "./service";
import { getStore, type HashOp, type Store } from "./store";

/**
 * The usage log the owner's other game sites share with this one. The contract is fixed, and the
 * other sites already write to it: an index hash of `<site>:<day>` fields, and one hash per site
 * and Chicago day holding `first`, `last`, `e:<event>` counts and `p:<place>` counts. No expiry,
 * no app prefix. Everything read from it is untrusted text.
 */
export const USAGE_INDEX = "usage:index";
export const usageDayKey = (site: string, day: string) => `usage:${site}:${day}`;

const MAX_ROWS = 120;
const MAX_EVENTS = 12;
const MAX_PLACES = 8;
const MAX_LABEL = 60;
const MAX_BODY = 200;
const PER_IP_HOUR = 60;
const ALL_PER_DAY = 3000;
const DAY_MS = 24 * 3600 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-z0-9-]{1,32}$/;
const MAX_SITES = 40;
const MAX_SITE_EVENTS = 40;
const MAX_ORIGINS = 10;
const MAX_CONFIG = 32 * 1024;

/** Control and format characters dropped, spaces collapsed, cut to 60. */
const clip = (raw: string) => raw.replace(/\p{Cf}/gu, "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);

/** One site's entry in USAGE_SITES: display labels, and what the collector takes from it. */
export interface UsageSite {
  name?: string;
  events: Map<string, string>;
  origins: string[];
  accept: string[];
}
export interface UsageSites {
  sites: Map<string, UsageSite>;
  /** Every origin any site lists, for CORS. */
  origins: Set<string>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const label = (v: unknown) => (typeof v === "string" ? clip(v) || undefined : undefined);

/** An https origin with nothing after the host and port, as a browser sends it, or null. */
function httpsOrigin(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    const bare = u.pathname === "/" && !u.search && !u.hash && !u.username && !u.password;
    return u.protocol === "https:" && bare && v.replace(/\/$/, "") === u.origin ? u.origin : null;
  } catch {
    return null;
  }
}

function parseSite(v: unknown): UsageSite | null {
  if (!isRecord(v)) return null;
  const site: UsageSite = { events: new Map(), origins: [], accept: [] };
  const name = label(v.name);
  if (name) site.name = name;
  if (isRecord(v.events)) {
    for (const [id, raw] of Object.entries(v.events)) {
      const text = label(raw);
      if (ID_RE.test(id) && text && site.events.size < MAX_SITE_EVENTS) site.events.set(id, text);
    }
  }
  if (Array.isArray(v.origins)) {
    for (const raw of v.origins) {
      const o = httpsOrigin(raw);
      if (o && !site.origins.includes(o) && site.origins.length < MAX_ORIGINS) site.origins.push(o);
    }
  }
  if (Array.isArray(v.accept)) {
    for (const id of v.accept) {
      if (typeof id === "string" && ID_RE.test(id) && !site.accept.includes(id) && site.accept.length < MAX_SITE_EVENTS) site.accept.push(id);
    }
  }
  return site;
}

/**
 * The site table from USAGE_SITES: JSON of `{ "<site id>": { name, events, origins, accept } }`.
 * Anything unset, unreadable, or the wrong shape is an empty table; a bad entry or field is dropped
 * on its own. Never throws.
 */
export function parseUsageSites(raw: string | undefined): UsageSites {
  const out: UsageSites = { sites: new Map(), origins: new Set() };
  if (!raw || raw.length > MAX_CONFIG) return out;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!isRecord(json)) return out;
  for (const [id, entry] of Object.entries(json)) {
    if (out.sites.size >= MAX_SITES) break;
    const site = ID_RE.test(id) ? parseSite(entry) : null;
    if (!site) continue;
    out.sites.set(id, site);
    for (const o of site.origins) out.origins.add(o);
  }
  return out;
}

let cached: { raw: string | undefined; sites: UsageSites } | null = null;

/** The site table from the server's environment, parsed once per value. */
export function usageSites(): UsageSites {
  const raw = process.env.USAGE_SITES;
  if (!cached || cached.raw !== raw) cached = { raw, sites: parseUsageSites(raw) };
  return cached.sites;
}

const chicago = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });

/** The calendar day in America/Chicago, as YYYY-MM-DD. */
export function chicagoDay(ms: number): string {
  const parts = Object.fromEntries(chicago.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** "City, Region" from the host's geo headers, either part alone, or null with neither. */
export function placeFrom(city: string | null | undefined, region: string | null | undefined): string | null {
  let c = (city ?? "").trim();
  try {
    c = decodeURIComponent(c);
  } catch {
    // Keep the raw value.
  }
  const place = [clip(c), clip(region ?? "")].filter(Boolean).join(", ").slice(0, MAX_LABEL);
  return place || null;
}

export interface UsageCount {
  label: string;
  count: number;
}
export interface UsageDay {
  first: number | null;
  last: number | null;
  events: (UsageCount & { name: string })[];
  places: UsageCount[];
}
export interface UsageRow extends UsageDay {
  site: string;
  name: string;
  day: string;
}
export interface UsageLog {
  rows: UsageRow[];
  /** Every site-day in the index; more than the rows when the page stops at its cap. */
  total: number;
  more: boolean;
  /** Distinct sites with activity in the last 30 Chicago days, today included. */
  recentSites: number;
  /** Set when the index itself couldn't be read, so the page can say so rather than show nothing. */
  unreadable?: true;
}

/** A stored time in ms: finite, positive, and no later than the last date JavaScript can hold. */
export const time = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 8.64e15 ? n : null;
};
const count = (v: string) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const biggest = <T extends UsageCount>(a: T, b: T) => b.count - a.count || a.label.localeCompare(b.label);

/** One day hash, read defensively: only first, last, e:* and p:*, capped for display. Events take the site's labels. */
export function parseUsageDay(raw: Record<string, string> | null | undefined, labels: ReadonlyMap<string, string> = new Map()): UsageDay {
  const out: UsageDay = { first: null, last: null, events: [], places: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  out.first = time(raw.first);
  out.last = time(raw.last);
  for (const [field, value] of Object.entries(raw)) {
    const n = count(String(value));
    if (n === null) continue;
    if (field.startsWith("e:")) {
      const name = clip(field.slice(2));
      if (name) out.events.push({ name, label: labels.get(name) ?? name, count: n });
    } else if (field.startsWith("p:")) {
      const label = clip(field.slice(2));
      if (label) out.places.push({ label, count: n });
    }
  }
  out.events = out.events.sort(biggest).slice(0, MAX_EVENTS);
  out.places = out.places.sort(biggest).slice(0, MAX_PLACES);
  return out;
}

/** A `<site>:<day>` index field, or null for anything else. */
function indexEntry(field: string): { site: string; day: string } | null {
  const at = field.lastIndexOf(":");
  if (at <= 0) return null;
  const site = field.slice(0, at);
  const day = field.slice(at + 1);
  return DAY_RE.test(day) ? { site, day } : null;
}

/** Every site's usage, newest day first: the index in one read, then the day hashes in one pipeline. */
export async function readUsage(store: Store, now = Date.now(), sites: UsageSites = usageSites()): Promise<UsageLog> {
  let index: Record<string, string>;
  try {
    index = await store.hgetall(USAGE_INDEX);
  } catch (e) {
    // Another app may have put something other than a hash under the key.
    console.error("usage index read failed", e);
    return { rows: [], total: 0, more: false, recentSites: 0, unreadable: true };
  }
  const entries = Object.keys(index && typeof index === "object" && !Array.isArray(index) ? index : {})
    .map(indexEntry)
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .sort((a, b) => b.day.localeCompare(a.day) || a.site.localeCompare(b.site));
  const since = chicagoDay(now - 29 * DAY_MS);
  const recentSites = new Set(entries.filter((e) => e.day >= since).map((e) => e.site)).size;
  const shown = entries.slice(0, MAX_ROWS);
  const hashes = shown.length ? await store.hgetallMany(shown.map((e) => usageDayKey(e.site, e.day))) : [];
  const rows = shown.map((e, i) => {
    const site = sites.sites.get(e.site);
    return { site: e.site, name: site?.name ?? clip(e.site), day: e.day, ...parseUsageDay(hashes[i], site?.events) };
  });
  return { rows, total: entries.length, more: entries.length > MAX_ROWS, recentSites };
}

/** The body, or null when it is larger than `max` bytes. Stops reading as soon as it is. */
export async function readSmall(req: Request, max = MAX_BODY): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The site and event this body names, when that site takes that event from this origin, or null. */
function allowedPair(body: string | null, origin: string | null, sites: UsageSites): { site: string; event: string } | null {
  if (!body || !origin) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(msg)) return null;
  const { site, event } = msg;
  if (typeof site !== "string" || typeof event !== "string") return null;
  const rule = sites.sites.get(site);
  return rule && rule.origins.includes(origin) && rule.accept.includes(event) ? { site, event } : null;
}

/** The origin to name back in Access-Control-Allow-Origin, or null. */
export const corsOrigin = (origin: string | null, sites: UsageSites = usageSites()) => (origin && sites.origins.has(origin) ? origin : null);

/**
 * A count from a static site in USAGE_SITES. Writes only a site and event that site accepts, from
 * one of that site's own origins, within the rate limits, in one round trip. Never stores the address or
 * anything else from the body. A refused request costs no Redis call at all.
 */
export async function collectUsage(
  req: Request,
  store: Store = getStore(),
  now = Date.now(),
  sites: UsageSites = usageSites(),
): Promise<{ allowOrigin: string | null }> {
  const origin = req.headers.get("origin");
  const allowOrigin = corsOrigin(origin, sites);
  const pair = allowedPair(await readSmall(req), origin, sites);
  if (!pair) return { allowOrigin };
  const { site, event } = pair;
  const svc = new Service(store);
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
  if (!(await svc.allow("usage", ipBucket(ip), PER_IP_HOUR, 3600))) return { allowOrigin };
  if (!(await svc.allow("usage", "all", ALL_PER_DAY, 24 * 3600))) return { allowOrigin };

  const day = chicagoDay(now);
  const key = usageDayKey(site, day);
  const place = placeFrom(req.headers.get("x-vercel-ip-city"), req.headers.get("x-vercel-ip-country-region"));
  const ops: HashOp[] = [
    { op: "hsetnx", key, field: "first", value: String(now) },
    { op: "hset", key, field: "last", value: String(now) },
    { op: "hincrby", key, field: `e:${event}`, by: 1 },
    ...(place ? [{ op: "hincrby" as const, key, field: `p:${place}`, by: 1 }] : []),
    { op: "hset", key: USAGE_INDEX, field: `${site}:${day}`, value: "1" },
  ];
  try {
    await store.hbatch(ops);
  } catch (e) {
    console.error("usage write failed", e);
  }
  return { allowOrigin };
}
