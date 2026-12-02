"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PlayerView } from "@/lib/views";
import s from "./play.module.css";

const HOLD_MS = 800;
const R = 46;
const C = 2 * Math.PI * R;

/**
 * The wax seal. Press and hold (pointer, or Space/Enter) and a ring fills over
 * HOLD_MS; then the role shows until release. Nothing renders the role unless held.
 *
 * The moment the role shows counts as having looked: `markSeen` is called once, unless the
 * server already has this phone as seen. It resolves false when the post didn't land, so a
 * later hold can try again.
 */
export function Seal({
  view, big, onRevealed, markSeen,
}: { view: PlayerView; big?: boolean; onRevealed?: () => void; markSeen?: () => Promise<boolean> }) {
  const [holding, setHolding] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenSent = useRef(false);
  // The hold's timeout reads these after a poll may have changed them.
  const seen = useRef(view.seen);
  seen.current = view.seen;
  const mark = useRef(markSeen);
  mark.current = markSeen;

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    setOpen(false);
  }, []);
  const start = useCallback(() => {
    if (timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      setOpen(true);
      onRevealed?.();
      const post = mark.current;
      if (post && !seen.current && !seenSent.current) {
        seenSent.current = true;
        void post().then((ok) => {
          if (!ok) seenSent.current = false;
        });
      }
    }, HOLD_MS);
  }, [onRevealed]);

  // Hide the role if the tab goes to the background mid-hold.
  useEffect(() => {
    const off = () => document.hidden && stop();
    document.addEventListener("visibilitychange", off);
    window.addEventListener("blur", stop);
    return () => {
      document.removeEventListener("visibilitychange", off);
      window.removeEventListener("blur", stop);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [stop]);

  const traitor = view.me.effectiveTraitor || view.me.role === "traitor";
  return (
    <div className={`${s.sealWrap} ${big ? s.sealBig : ""}`}>
      <button
        type="button"
        className={`${s.seal} ${holding ? s.sealHolding : ""}`}
        aria-label="Hold to see your role"
        aria-describedby="seal-hint"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Synthetic or already-released pointers can't be captured; the hold still works.
          }
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat) start();
          }
        }}
        onKeyUp={(e) => {
          if (e.key === " " || e.key === "Enter") stop();
        }}
        onBlur={stop}
      >
        <svg viewBox="0 0 100 100" className={s.ring} aria-hidden>
          <circle cx="50" cy="50" r={R} className={s.ringTrack} />
          <circle cx="50" cy="50" r={R} className={s.ringFill} style={{ strokeDasharray: C, strokeDashoffset: holding ? 0 : C }} />
        </svg>
        <span className={s.wax} aria-hidden>
          <span className={s.waxMark}>❦</span>
        </span>
      </button>
      <p id="seal-hint" className={s.sealHint}>
        {big ? "Press and hold the seal" : "Hold the seal"}
      </p>

      {open &&
        createPortal(
          <div className={`${s.roleCard} ${traitor ? s.roleTraitor : s.roleFaithful}`} role="status" aria-live="assertive">
            <p className="eyebrow">{view.me.name}, you are</p>
            <p className={s.roleName}>{traitor ? "A Traitor" : "Faithful"}</p>
            {traitor ? (
              view.team && view.team.length > 0 ? (
                <div className={s.roleTeam}>
                  <p className="muted">Your fellow Traitors</p>
                  <ul>
                    {view.team.map((t) => (
                      <li key={t.name} className={t.status !== "alive" ? s.outName : ""}>
                        {t.name}
                        {t.status !== "alive" ? ` (${t.status})` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="muted">You work alone.</p>
              )
            ) : (
              <p className="lede">Find the Traitors before they find you.</p>
            )}
            {view.me.recruited ? <p className="muted">Recruited in round {view.me.recruited}.</p> : null}
            <p className={s.roleRelease}>Let go to hide</p>
          </div>,
          document.body,
        )}
    </div>
  );
}
