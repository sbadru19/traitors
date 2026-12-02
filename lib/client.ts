"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export async function post(
  url: string,
  body: unknown,
): Promise<{ ok: boolean; status: number; error?: string; narration?: string | null; rev?: string }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, status: r.status, ...j } : { ok: false, status: r.status, error: j.error || "Something went wrong." };
  } catch {
    return { ok: false, status: 0, error: "No connection. Check your Wi-Fi or signal and try again." };
  }
}

/**
 * Server time minus this device's clock. Every countdown ends at a server timestamp, so a phone
 * or laptop whose clock is off would otherwise show the wrong time left.
 */
let skew = 0;
export const serverNow = () => Date.now() + skew;
function noteServerTime(now: unknown, sentAt: number, gotAt: number) {
  if (typeof now === "number" && Number.isFinite(now)) skew = now - (sentAt + gotAt) / 2;
}

/** Server-clock "now" that ticks every `ms` while `active`. Reads the clock as soon as it starts. */
export function useServerNow(active: boolean, ms = 250) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (!active) return;
    setNow(serverNow());
    const id = setInterval(() => setNow(serverNow()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return now;
}

/** Polls a versioned endpoint; the server answers {same:true} when nothing changed. */
export function usePoll<T>(url: string, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "signed-out" | "offline">("loading");
  /** The server's reason when it signed this screen out (the host removed this guest, say). */
  const [signedOutMessage, setSignedOutMessage] = useState<string | null>(null);
  const ver = useRef<string>("-1");
  const busy = useRef(false);

  const tick = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const sentAt = Date.now();
      const r = await fetch(`${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(ver.current)}`, { cache: "no-store" });
      const gotAt = Date.now();
      if (r.status === 401) {
        const j = await r.json().catch(() => ({}));
        ver.current = "-1";
        setData(null);
        setSignedOutMessage(typeof j.message === "string" ? j.message : null);
        setStatus("signed-out");
        return;
      }
      const j = await r.json();
      noteServerTime(j.now, sentAt, gotAt);
      if (!r.ok) {
        setStatus("offline");
        return;
      }
      setStatus("ok");
      if (j.same) return;
      ver.current = String(j.v);
      setData(j as T);
    } catch {
      setStatus("offline");
    } finally {
      busy.current = false;
    }
  }, [url]);

  const refresh = useCallback(() => {
    ver.current = "-1";
    busy.current = false;
    void tick();
  }, [tick]);

  useEffect(() => {
    void tick();
    const id = setInterval(() => {
      if (!document.hidden) void tick();
    }, ms);
    const onVis = () => !document.hidden && void tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [tick, ms]);

  return { data, status, refresh, signedOutMessage };
}

export const listNames = (n: string[]) => (n.length < 2 ? n.join("") : n.slice(0, -1).join(", ") + " and " + n[n.length - 1]);
export const STEP_NAMES: Record<string, string> = {
  breakfast: "Breakfast", mission: "Mission", roundtable: "Round Table", night: "Night", fire: "Fire of Truth",
};
