"use client";
import { useServerNow } from "@/lib/client";
import type { Timer } from "@/lib/types";

export const timerLeft = (t: Timer, now: number) => (t.running && t.endsAt ? Math.max(0, t.endsAt - now) : t.remainingMs);
export const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Ticks on the server's clock while the timer runs; renders m:ss. */
export function Countdown({ timer, className }: { timer: Timer; className?: string }) {
  const now = useServerNow(timer.running);
  const left = timerLeft(timer, now);
  return (
    <span className={className} data-done={left === 0 || undefined} data-paused={!timer.running || undefined} role="timer">
      {clock(left)}
    </span>
  );
}
