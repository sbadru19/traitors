import { createHmac, timingSafeEqual } from "node:crypto";

export const PLAYER_COOKIE = "ft_p";
export const HOST_COOKIE = "ft_h";
const MAX_AGE_S = 60 * 60 * 24 * 7;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.VERCEL) throw new Error("SESSION_SECRET must be set to at least 32 characters.");
  return "dev-only-secret-not-for-production-use-000";
}
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const mac = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");

export function sign(payload: Record<string, string | number>): string {
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + MAX_AGE_S }));
  return `${body}.${mac(body)}`;
}

export function verify<T extends Record<string, unknown>>(token: string | undefined | null): T | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(mac(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString()) as T & { exp?: number };
    if (!data.exp || data.exp < Date.now() / 1000) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Ties the admin cookie to the admin key in force when it was minted, without carrying the key:
 * change ADMIN_KEY and every admin cookie stops working.
 */
export const adminKeyTag = (key: string) => mac(`admin-key:${key}`).slice(0, 22);

/** An unguessable stand-in for the chat counter, so only a phone that was sent it can echo it back. Per phone, so two Traitors never hold the same one. */
export const chatTag = (gid: string, pid: string, n: number) => mac(`chat:${gid}:${pid}:${n}`).slice(0, 12);
/** The same for one guest's private notepad counter. Looks exactly like a chat tag. */
export const noteTag = (gid: string, pid: string, n: number) => mac(`note:${gid}:${pid}:${n}`).slice(0, 12);

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: MAX_AGE_S,
};

/** Constant-time comparison of two PINs or keys. */
export function keysMatch(given: string, want: string): boolean {
  if (!given || !want) return false;
  const a = createHmac("sha256", "cmp").update(given).digest();
  const b = createHmac("sha256", "cmp").update(want).digest();
  return timingSafeEqual(a, b);
}
