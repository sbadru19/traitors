import { Redis } from "@upstash/redis";

/** The handful of Redis operations the game needs. Every value is a string. */
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** Set only if absent, expiring after ttlMs. Returns true when this call set it. */
  setNx(key: string, value: string, ttlMs: number): Promise<boolean>;
  del(key: string): Promise<void>;
  hset(key: string, field: string, value: string): Promise<void>;
  /** Set a hash field only if it is absent. Returns true when this call set it. */
  hsetNx(key: string, field: string, value: string): Promise<boolean>;
  hgetall(key: string): Promise<Record<string, string>>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  /** Several plain values in one round trip. */
  mget(keys: string[]): Promise<(string | null)[]>;
  expire(key: string, seconds: number): Promise<void>;
  rpush(key: string, value: string): Promise<void>;
  lrange(key: string): Promise<string[]>;
  /** Keep only items start..stop (inclusive; negative counts from the end), as Redis LTRIM. */
  ltrim(key: string, start: number, stop: number): Promise<void>;
  /** Remove and return the last item, or null when the list is empty. */
  rpop(key: string): Promise<string | null>;
  /** Every key matching a glob pattern (`*` only), as a full SCAN MATCH cursor loop. */
  scan(pattern: string): Promise<string[]>;
  /** Several hashes in one round trip. A missing key, or one that isn't a hash, reads as {}. */
  hgetallMany(keys: string[]): Promise<Record<string, string>[]>;
  /** Several hash writes, in order, in one round trip. */
  hbatch(ops: HashOp[]): Promise<void>;
}

export type HashOp =
  | { op: "hset"; key: string; field: string; value: string }
  | { op: "hsetnx"; key: string; field: string; value: string }
  | { op: "hincrby"; key: string; field: string; by: number };

const isHash = (v: unknown): v is Record<string, string> => !!v && typeof v === "object" && !Array.isArray(v);

export class MemoryStore implements Store {
  private kv = new Map<string, { v: unknown; exp?: number }>();
  private live(key: string) {
    const e = this.kv.get(key);
    if (e?.exp && e.exp < Date.now()) {
      this.kv.delete(key);
      return undefined;
    }
    return e;
  }
  async get(k: string) {
    const e = this.live(k);
    return typeof e?.v === "string" ? e.v : null;
  }
  async set(k: string, v: string) {
    this.kv.set(k, { v });
  }
  async setNx(k: string, v: string, ttlMs: number) {
    if (this.live(k)) return false;
    this.kv.set(k, { v, exp: Date.now() + ttlMs });
    return true;
  }
  async del(k: string) {
    this.kv.delete(k);
  }
  async hset(k: string, f: string, v: string) {
    const e = this.live(k);
    const h = (e?.v as Record<string, string>) ?? {};
    h[f] = v;
    this.kv.set(k, { v: h, exp: e?.exp });
  }
  async hsetNx(k: string, f: string, v: string) {
    const e = this.live(k);
    const h = (e?.v as Record<string, string>) ?? {};
    if (f in h) return false;
    h[f] = v;
    this.kv.set(k, { v: h, exp: e?.exp });
    return true;
  }
  async hgetall(k: string) {
    return { ...((this.live(k)?.v as Record<string, string>) ?? {}) };
  }
  async incr(k: string) {
    const e = this.live(k);
    const n = Number(e?.v ?? 0) + 1;
    this.kv.set(k, { v: String(n), exp: e?.exp });
    return n;
  }
  async decr(k: string) {
    const e = this.live(k);
    const n = Number(e?.v ?? 0) - 1;
    this.kv.set(k, { v: String(n), exp: e?.exp });
    return n;
  }
  async mget(keys: string[]) {
    return keys.map((k) => {
      const v = this.live(k)?.v;
      return typeof v === "string" ? v : null;
    });
  }
  async expire(k: string, s: number) {
    const e = this.live(k);
    if (e) e.exp = Date.now() + s * 1000;
  }
  async rpush(k: string, v: string) {
    const e = this.live(k);
    const l = (e?.v as string[]) ?? [];
    l.push(v);
    this.kv.set(k, { v: l, exp: e?.exp });
  }
  async lrange(k: string) {
    return [...((this.live(k)?.v as string[]) ?? [])];
  }
  async ltrim(k: string, start: number, stop: number) {
    const e = this.live(k);
    if (!e) return;
    const l = e.v as string[];
    const from = start < 0 ? Math.max(0, l.length + start) : start;
    const to = stop < 0 ? l.length + stop : Math.min(stop, l.length - 1);
    const kept = from > to ? [] : l.slice(from, to + 1);
    if (kept.length) this.kv.set(k, { v: kept, exp: e.exp });
    else this.kv.delete(k);
  }
  async rpop(k: string) {
    const e = this.live(k);
    const l = e?.v as string[] | undefined;
    if (!l?.length) return null;
    const v = l.pop()!;
    if (!l.length) this.kv.delete(k);
    return v;
  }
  async scan(pattern: string) {
    const re = new RegExp(`^${pattern.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return [...this.kv.keys()].filter((k) => this.live(k) && re.test(k));
  }
  async hgetallMany(keys: string[]) {
    return keys.map((k) => {
      const v = this.live(k)?.v;
      return isHash(v) ? { ...v } : {};
    });
  }
  async hbatch(ops: HashOp[]) {
    for (const o of ops) {
      const e = this.live(o.key);
      const h = (e?.v as Record<string, string>) ?? {};
      if (o.op === "hset") h[o.field] = o.value;
      else if (o.op === "hsetnx") h[o.field] ??= o.value;
      else h[o.field] = String(Number(h[o.field] ?? 0) + o.by);
      this.kv.set(o.key, { v: h, exp: e?.exp });
    }
  }
}

/** With automaticDeserialization off, Upstash answers HGETALL with a flat [field, value, ...] list. */
export function flatHashToRecord(raw: unknown): Record<string, string> {
  if (Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) out[String(raw[i])] = String(raw[i + 1]);
    return out;
  }
  if (raw && typeof raw === "object") {
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  }
  return {};
}

class UpstashStore implements Store {
  constructor(private r: Redis) {}
  async get(k: string) {
    const v = await this.r.get<string>(k);
    return v ?? null;
  }
  async set(k: string, v: string) {
    await this.r.set(k, v);
  }
  async setNx(k: string, v: string, ttlMs: number) {
    return (await this.r.set(k, v, { nx: true, px: ttlMs })) === "OK";
  }
  async del(k: string) {
    await this.r.del(k);
  }
  async hset(k: string, f: string, v: string) {
    await this.r.hset(k, { [f]: v });
  }
  async hsetNx(k: string, f: string, v: string) {
    return (await this.r.hsetnx(k, f, v)) === 1;
  }
  async hgetall(k: string) {
    return flatHashToRecord(await this.r.hgetall(k));
  }
  async incr(k: string) {
    return this.r.incr(k);
  }
  async decr(k: string) {
    return this.r.decr(k);
  }
  async mget(keys: string[]) {
    const out = await this.r.mget<(string | null)[]>(...keys);
    return out.map((v) => (v === null || v === undefined ? null : String(v)));
  }
  async expire(k: string, s: number) {
    await this.r.expire(k, s);
  }
  async rpush(k: string, v: string) {
    await this.r.rpush(k, v);
  }
  async lrange(k: string) {
    return this.r.lrange<string>(k, 0, -1);
  }
  async ltrim(k: string, start: number, stop: number) {
    await this.r.ltrim(k, start, stop);
  }
  async rpop(k: string) {
    const v = await this.r.rpop<string>(k);
    return v === null || v === undefined ? null : String(v);
  }
  async scan(pattern: string) {
    const out: string[] = [];
    let cursor = "0";
    do {
      const [next, keys] = await this.r.scan(cursor, { match: pattern, count: 500 });
      out.push(...keys);
      cursor = String(next);
    } while (cursor !== "0");
    return [...new Set(out)];
  }
  async hgetallMany(keys: string[]) {
    if (!keys.length) return [];
    const p = this.r.pipeline();
    for (const k of keys) p.hgetall(k);
    // Per-command errors, so one key of the wrong type reads as empty instead of failing the rest.
    const out = await p.exec<unknown[]>({ keepErrors: true });
    return out.map((x) => (x.error ? {} : flatHashToRecord(x.result)));
  }
  async hbatch(ops: HashOp[]) {
    if (!ops.length) return;
    const p = this.r.pipeline();
    for (const o of ops) {
      if (o.op === "hset") p.hset(o.key, { [o.field]: o.value });
      else if (o.op === "hsetnx") p.hsetnx(o.key, o.field, o.value);
      else p.hincrby(o.key, o.field, o.by);
    }
    await p.exec();
  }
}

let cached: Store | null = null;
const g = globalThis as unknown as { __ftMemoryStore?: MemoryStore };

export function getStore(): Store {
  if (cached) return cached;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    cached = new UpstashStore(new Redis({ url, token, automaticDeserialization: false, enableAutoPipelining: true }));
  } else {
    if (process.env.VERCEL) throw new Error("Redis is not configured. Connect Upstash for Redis to this Vercel project.");
    g.__ftMemoryStore ??= new MemoryStore();
    cached = g.__ftMemoryStore;
  }
  return cached;
}
