"use client";
import { useId, useState } from "react";
import type { Timer } from "@/lib/types";
import { useServerNow } from "@/lib/client";
import { clock, timerLeft } from "../../Countdown";
import s from "./tv.module.css";

/* Everything here is decoration: aria-hidden, no text a test or a screen reader would trip on. */

type Css = React.CSSProperties & Record<`--${string}`, string | number>;

/** A phase offset so a looping animation keeps its place when its stage remounts. Fixed per mount. */
function usePhase(periodMs: number) {
  const [d] = useState(() => `${-(Date.now() % periodMs)}ms`);
  return d;
}

/* ---------------- candles ---------------- */

/**
 * One taper: brass dish, wax, wick, and a flame built from three nested layers on unrelated
 * periods (3.7 s sway, 1.9 s stretch, 1.3 s core) so the combined motion never visibly repeats.
 * A warm halo sits on the wall behind it and a faint shadow leans away from the room.
 */
export function Candle({ height, lit = true, delay = 0, gutter = false, phase = 0, className = "" }: {
  height: number; lit?: boolean; delay?: number; gutter?: boolean; phase?: number; className?: string;
}) {
  const style: Css = { "--ch": height, "--d": `${delay}ms`, "--ph": phase };
  return (
    <div className={`${s.candle} ${lit ? "" : s.snuffed} ${gutter ? s.guttering : ""} ${className}`} style={style} aria-hidden>
      <span className={s.haloHost}>
        <span className={s.halo} />
      </span>
      <span className={s.wallShadow} />
      <span className={s.taper} />
      <span className={s.dish} />
      <span className={s.smoke} />
      <span className={s.flameHost}>
        <span className={s.flameSway}>
          <span className={s.flameBody}>
            <span className={s.flameCore} />
          </span>
        </span>
      </span>
    </div>
  );
}

/** Edge candles, outer then inner on each side. `lit` says how many burn: 4, 2 (the outer pair) or 0. */
const SLOTS = [
  { key: "lo", cls: "candleLo", h: 11, ph: 0.3, outAt: 2 },
  { key: "li", cls: "candleLi", h: 8, ph: 1.7, outAt: 0 },
  { key: "ri", cls: "candleRi", h: 8, ph: 0.9, outAt: 1 },
  { key: "ro", cls: "candleRo", h: 11, ph: 2.4, outAt: 3 },
] as const;

export function Candles({ lit, gutter }: { lit: 0 | 2 | 4; gutter?: boolean }) {
  return (
    <div className={s.candles} aria-hidden>
      {SLOTS.map((c) => {
        const on = lit === 4 || (lit === 2 && (c.key === "lo" || c.key === "ro"));
        // They go out one by one, 300 ms apart, alternating sides: over 1.2 s the room goes dark.
        return <Candle key={c.key} height={c.h} lit={on} delay={c.outAt * 300} gutter={gutter && on} phase={c.ph} className={s[c.cls]} />;
      })}
    </div>
  );
}

/** Night: one small taper per player along the bottom, lit as each phone locks in. */
export function LockCandles({ done, total }: { done: number; total: number }) {
  return (
    <div className={s.lockRow} aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`${s.lockCandle} ${i < done ? s.lockLit : ""}`} style={{ "--ph": (i * 0.37) % 1.3 } as Css}>
          <span className={s.lockFlame}>
            <span />
          </span>
        </span>
      ))}
    </div>
  );
}

/* ---------------- wax seal ---------------- */

const blob = (() => {
  const pts = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    const r = 46 + 1.8 * Math.sin(5 * a + 0.4) + 1.1 * Math.sin(11 * a + 1.3);
    return `${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`;
  });
  return `M${pts.join("L")}Z`;
})();
/** The crack runs top to bottom, a little off centre. */
const CRACK = [[53, 0], [47, 17], [55, 33], [45, 51], [54, 68], [47, 85], [51, 100]] as const;
const crackPts = CRACK.map(([x, y]) => `${x},${y}`).join(" ");
const leftPoly = `0,0 ${crackPts} 0,100`;
const rightPoly = `100,0 ${crackPts} 100,100`;

function SealArt({ half }: { half?: "l" | "r" }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 100 100" className={s.sealSvg}>
      <defs>
        <radialGradient id={`w${id}`} cx="36%" cy="30%" r="75%">
          <stop offset="0" stopColor="#b8404a" />
          <stop offset="0.48" stopColor="#7a141e" />
          <stop offset="1" stopColor="#3e0810" />
        </radialGradient>
        {half && (
          <clipPath id={`c${id}`}>
            <polygon points={half === "l" ? leftPoly : rightPoly} />
          </clipPath>
        )}
      </defs>
      <g clipPath={half ? `url(#c${id})` : undefined}>
        <path d={blob} fill={`url(#w${id})`} />
        <circle cx="50" cy="50" r="33" fill="none" stroke="rgba(20,2,4,0.6)" strokeWidth="1.4" />
        <circle cx="50" cy="50.8" r="33" fill="none" stroke="rgba(255,200,190,0.16)" strokeWidth="0.8" />
        {/* A fleuron pressed into the wax, drawn as four petals so no glyph lands in the page text. */}
        <g fill="rgba(255,214,200,0.42)" stroke="rgba(20,2,4,0.45)" strokeWidth="0.6">
          {[0, 90, 180, 270].map((r) => (
            <path key={r} transform={`rotate(${r} 50 50)`} d="M50 50 C44 42 44 32 50 26 C56 32 56 42 50 50 Z" />
          ))}
          <circle cx="50" cy="50" r="3" />
        </g>
      </g>
    </svg>
  );
}

/** An unbroken seal, breathing slowly. Shown while the roles are dealt and while a name waits on its verdict. */
export function SealWhole({ className = "" }: { className?: string }) {
  return (
    <div className={`${s.sealWhole} ${className}`} aria-hidden>
      <span className={s.sealGlow} />
      <SealArt />
    </div>
  );
}

/** The seal at the banishment: whole until the allegiance is read, then a crack draws in and it splits. */
export function SealCrack({ cracked }: { cracked: boolean }) {
  if (!cracked) return <SealWhole className={s.sealAtStake} />;
  return (
    <div className={s.sealCrack} aria-hidden>
      <div className={`${s.sealHalf} ${s.sealHalfL}`}>
        <SealArt half="l" />
      </div>
      <div className={`${s.sealHalf} ${s.sealHalfR}`}>
        <SealArt half="r" />
      </div>
      <svg viewBox="0 0 100 100" className={s.crackLine}>
        <polyline points={crackPts} pathLength={1} />
      </svg>
    </div>
  );
}

/* ---------------- round table medallion ---------------- */

function Rose({ bright }: { bright?: boolean }) {
  const ticks = Array.from({ length: 64 }, (_, i) => {
    const a = (i / 64) * 2 * Math.PI;
    const r1 = i % 8 === 0 ? 86 : 90;
    return <line key={i} x1={100 + r1 * Math.cos(a)} y1={100 + r1 * Math.sin(a)} x2={100 + 94 * Math.cos(a)} y2={100 + 94 * Math.sin(a)} />;
  });
  const star = (r: number, w: number, rot: number) =>
    Array.from({ length: 4 }, (_, i) => {
      const a = rot + (i / 4) * 2 * Math.PI;
      const p = (ang: number, rr: number) => `${100 + rr * Math.cos(ang)},${100 + rr * Math.sin(ang)}`;
      return <polygon key={i} points={`${p(a, r)} ${p(a + Math.PI / 4, w)} 100,100 ${p(a - Math.PI / 4, w)}`} />;
    });
  return (
    <svg viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth={bright ? 0.9 : 0.6}>
      <circle cx="100" cy="100" r="96" />
      <circle cx="100" cy="100" r="94" />
      <circle cx="100" cy="100" r="62" strokeWidth="0.4" />
      <g strokeWidth="0.5">{ticks}</g>
      <g>{star(84, 16, -Math.PI / 2)}</g>
      <g strokeWidth="0.45">{star(58, 12, -Math.PI / 4)}</g>
    </svg>
  );
}

/**
 * The compass rose in brass. It turns once every four minutes, and every twenty seconds a band of
 * light crosses it: a window that slides one way while its contents slide back, so only transforms move.
 * With `gauge`, a ring of notches around it lights one notch per vote.
 */
export function Medallion({ gauge }: { gauge?: { n: number; of: number } }) {
  const turn = usePhase(240_000);
  const sweep = usePhase(20_000);
  return (
    <div className={s.medallion} aria-hidden>
      <div className={s.rotor} style={{ animationDelay: turn }}>
        <Rose />
      </div>
      <div className={s.sheenBand} style={{ animationDelay: sweep }}>
        <div className={s.sheenInner} style={{ animationDelay: sweep }}>
          <div className={`${s.rotor} ${s.rotorBright}`} style={{ animationDelay: turn }}>
            <Rose bright />
          </div>
        </div>
      </div>
      {gauge && gauge.of > 0 && <Gauge n={gauge.n} of={gauge.of} />}
    </div>
  );
}

function Gauge({ n, of }: { n: number; of: number }) {
  const R = 103;
  const gap = Math.min(2.4, 90 / of) * (Math.PI / 180);
  const p = (a: number) => `${(110 + R * Math.cos(a)).toFixed(2)} ${(110 + R * Math.sin(a)).toFixed(2)}`;
  return (
    <svg viewBox="0 0 220 220" className={s.gauge}>
      {Array.from({ length: of }, (_, i) => {
        const a0 = -Math.PI / 2 + (i / of) * 2 * Math.PI + gap / 2;
        const a1 = -Math.PI / 2 + ((i + 1) / of) * 2 * Math.PI - gap / 2;
        return <path key={i} d={`M${p(a0)} A${R} ${R} 0 0 1 ${p(a1)}`} className={i < n ? s.notchOn : s.notch} />;
      })}
    </svg>
  );
}

/* ---------------- night, breakfast ---------------- */

/** A Highlands turret against the night: corbelled, a conical roof, one window lit. */
export function Turret() {
  return (
    <div className={s.turret} aria-hidden>
      <svg viewBox="0 0 120 420" className={s.turretSvg}>
        <path
          d="M60 0 L61.2 14 L104 118 L96 118 L96 126 L90 132 L90 420 L30 420 L30 132 L24 126 L24 118 L16 118 L58.8 14 Z
             M14 112 h92 v8 h-92 Z"
          fill="#060505"
          stroke="rgba(143, 179, 163, 0.16)"
          strokeWidth="0.8"
        />
        <path d="M30 236 h60 v6 h-60 Z" fill="rgba(143, 179, 163, 0.05)" />
        <path d="M53 186 v-12 a7 7 0 0 1 14 0 v12 Z" fill="#1a1410" />
      </svg>
      <span className={s.turretGlow} />
      <span className={s.turretWindow} />
    </div>
  );
}

/** A heater shield in brass, with a glint that crosses it once. */
export function ShieldMark() {
  const id = useId().replace(/:/g, "");
  const shape = "M50 6 L88 18 V50 C88 73 71 88 50 96 C29 88 12 73 12 50 V18 Z";
  return (
    <svg viewBox="0 0 100 100" className={s.shield} aria-hidden>
      <defs>
        <linearGradient id={`b${id}`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#f0d690" />
          <stop offset="0.5" stopColor="#c8a253" />
          <stop offset="1" stopColor="#7d5f26" />
        </linearGradient>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff6dc" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff6dc" stopOpacity="0.85" />
          <stop offset="1" stopColor="#fff6dc" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`k${id}`}>
          <path d={shape} />
        </clipPath>
      </defs>
      <path d={shape} fill={`url(#b${id})`} stroke="#5a4319" strokeWidth="2" />
      <path d="M50 16 L78 25 V50 C78 67 66 79 50 86 C34 79 22 67 22 50 V25 Z" fill="none" stroke="rgba(20,18,16,0.35)" strokeWidth="1.6" />
      <g clipPath={`url(#k${id})`}>
        <rect className={s.shieldGlint} x="-40" y="-20" width="34" height="140" fill={`url(#g${id})`} />
      </g>
    </svg>
  );
}

/* ---------------- clock ---------------- */

/** The TV's countdown. The last ten seconds turn amber and each second lands with a visible tick. */
export function TvClock({ timer, className }: { timer: Timer; className?: string }) {
  const now = useServerNow(timer.running);
  const left = timerLeft(timer, now);
  const secs = Math.ceil(left / 1000);
  const low = timer.running && left > 0 && left <= 10_000;
  return (
    <span className={className} data-done={left === 0 || undefined} data-paused={!timer.running || undefined} data-low={low || undefined} role="timer">
      <span key={low ? secs : "steady"} className={low ? s.tick : undefined}>
        {clock(left)}
      </span>
    </span>
  );
}
