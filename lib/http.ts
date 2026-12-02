import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { GameError } from "./engine";
import { SignedOut } from "./service";
import { HOST_COOKIE, PLAYER_COOKIE, TV_COOKIE, verify } from "./session";

export const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export const bad = (msg: string, status = 400) => json({ error: msg }, status);

export async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for") || "").split(",")[0].trim() || h.get("x-real-ip") || "local";
}

/**
 * The rate-limit key for an address. IPv6 hands every home a /64, so one guesser can rotate
 * through billions of addresses; count them as one. IPv4-mapped IPv6 reads as plain IPv4.
 */
export function ipBucket(raw: string): string {
  const ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip.includes(":")) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(":") + "::/64";
}

type ReadCookie = (name: string) => string | undefined;

export function playerFrom(read: ReadCookie) {
  const s = verify<{ g: string; p: string; s?: number }>(read(PLAYER_COOKIE));
  return s && typeof s.g === "string" && typeof s.p === "string" ? s : null;
}
/** Host routes: a host token for one game, only in the host cookie. */
export function hostFrom(read: ReadCookie): { g: string } | null {
  const s = verify<{ host: number; g: string }>(read(HOST_COOKIE));
  return s?.host === 1 && typeof s.g === "string" ? { g: s.g } : null;
}
/** The TV's state route: a TV token in the TV cookie, or a host token in the host cookie. */
export function tvFrom(read: ReadCookie): { g: string } | null {
  const h = hostFrom(read);
  if (h) return h;
  const s = verify<{ tv: number; g: string }>(read(TV_COOKIE));
  return s?.tv === 1 && typeof s.g === "string" ? { g: s.g } : null;
}

const jar = async (): Promise<ReadCookie> => {
  const c = await cookies();
  return (name) => c.get(name)?.value;
};
export const playerSession = async () => playerFrom(await jar());
export const hostSession = async () => hostFrom(await jar());
export const tvSession = async () => tvFrom(await jar());

/** Same-origin check for state-changing requests. */
export async function sameOrigin() {
  const h = await headers();
  const origin = h.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === h.get("host");
  } catch {
    return false;
  }
}

export async function readJson(req: Request, max = 8_000): Promise<unknown> {
  const text = await req.text();
  if (text.length > max) throw new GameError("Request too large.");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new GameError("Malformed request.");
  }
}

export function handle(fn: () => Promise<Response>) {
  return fn().catch((e: unknown) => {
    if (e instanceof SignedOut) return json({ error: "signed-out" }, 401);
    if (e instanceof GameError) return bad(e.message, 409);
    if (e instanceof z.ZodError) return bad("That request didn't look right.", 400);
    console.error(e);
    return bad("Something went wrong on the server.", 500);
  });
}
