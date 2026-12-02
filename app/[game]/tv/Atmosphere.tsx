"use client";
import { useEffect, useRef } from "react";
import { onBurst, stillness, type Burst, type Rect } from "./atmo";

/**
 * The TV's one particle canvas: embers drifting up out of the lower third, chalk dust when a slate
 * lands, ash off a burning name, and at the Fire of Truth a low-poly fire along the bottom edge.
 *
 * Budget: one 2D canvas at 1x device pixels, one requestAnimationFrame loop, paused while the tab
 * is hidden. Sprites are pre-rendered once; a frame is a clear, a few dozen flat polygon fills,
 * and up to a few hundred drawImage calls. Reduced motion draws one still frame and stops.
 */
export type Weather = "ambient" | "night" | "dawn" | "fire" | "chalk";

const EMBERS_PER_S: Record<Weather, number> = { ambient: 2.4, night: 0.5, dawn: 0.2, fire: 16, chalk: 0 };
const MAX = 420;

type Kind = 0 | 1 | 2; // ember, chalk, ash flake
type P = { k: Kind; x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; ph: number; full: boolean };
type Emitter = { rect: Rect; t0: number; dur: number; acc: number };
type Tongue = { x: number; w: number; k: number; ph: number; sp: number };

/** A soft ember: hot core, amber body, falling off to nothing. Drawn once, stamped many times. */
function emberSprite() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255, 241, 201, 1)");
  r.addColorStop(0.12, "rgba(255, 196, 110, 0.95)");
  r.addColorStop(0.35, "rgba(232, 106, 23, 0.35)");
  r.addColorStop(1, "rgba(232, 106, 23, 0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return c;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function Atmosphere({ weather, className }: { weather: Weather; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const relayout = useRef<() => void>(() => {});
  const weatherRef = useRef(weather);
  weatherRef.current = weather;

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d", { alpha: true })!;
    const sprite = emberSprite();
    const ps: P[] = [];
    const emitters: Emitter[] = [];
    let tongues: Tongue[] = [];
    let W = 0;
    let H = 0;
    let hearth = 0; // the y the fire stands on: the top of the narrator's ledge
    let t = 0;
    let carry = 0;
    let raf = 0;
    let last = 0;
    const still = stillness();

    const layout = () => {
      // 1x pixels on purpose: embers and flame facets are soft, and a retina laptop would quadruple the fill.
      W = canvas.width = Math.max(1, Math.round(canvas.clientWidth));
      H = canvas.height = Math.max(1, Math.round(canvas.clientHeight));
      const ledge = canvas.parentElement?.querySelector("[data-hearth]")?.getBoundingClientRect();
      hearth = ledge ? ledge.top - canvas.getBoundingClientRect().top + 8 : H;
      const n = Math.max(12, Math.round(W / 52));
      tongues = Array.from({ length: n }, (_, i) => ({
        x: ((i + 0.5) / n) * W + rand(-0.35, 0.35) * (W / n),
        w: rand(2, 3.6) * (W / n),
        k: Math.random() < 0.25 ? rand(0.85, 1.15) : rand(0.38, 0.8),
        ph: rand(0, Math.PI * 2),
        sp: rand(1.7, 2.9),
      }));
    };

    const spawnEmber = (full: boolean, x?: number, y?: number) => {
      if (ps.length >= MAX) return;
      // Ambient embers rise from the candle corners only, never behind the words; the fire's come off the whole hearth.
      const px = x ?? (full ? rand(0, W) : (Math.random() < 0.5 ? rand(0.005, 0.075) : rand(0.925, 0.995)) * W);
      const py = y ?? (full ? hearth - rand(0.02, 0.16) * H : H - rand(0, 0.12) * H);
      const life = full ? rand(4, 7.5) : rand(5, 8.5);
      const rise = (full ? rand(0.75, 1.05) : rand(0.18, 0.36)) * H;
      ps.push({ k: 0, x: px, y: py, vx: rand(-6, 6), vy: -rise / life, age: 0, life, size: rand(9, 20), ph: rand(0, 6.3), full });
    };

    const spawnChalk = (r: Rect, n: number, spread: number) => {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      for (let i = 0; i < n && ps.length < MAX; i++) {
        // Mostly off the bottom edge and the lower sides, the way dust falls off a set-down slate.
        const side = Math.random();
        const x = side < 0.7 ? rand(r.x, r.x + r.w) : side < 0.85 ? r.x : r.x + r.w;
        const y = side < 0.7 ? r.y + r.h : rand(r.y + r.h * 0.5, r.y + r.h);
        const dx = x - cx;
        const dy = y - cy;
        const len = Math.hypot(dx, dy) || 1;
        const sp = rand(20, 80) * spread;
        ps.push({ k: 1, x, y, vx: (dx / len) * sp, vy: (dy / len) * sp * 0.6 - rand(4, 18), age: 0, life: rand(0.7, 1.3), size: rand(1.2, 3.2), ph: 0, full: false });
      }
    };

    const apply = (b: Burst) => {
      if (still) return;
      if (b.kind === "dust") spawnChalk(b.rect, 22, 1);
      else if (b.kind === "puff") spawnChalk(b.rect, 70, 1.8);
      else emitters.push({ rect: b.rect, t0: t, dur: b.ms / 1000, acc: 0 });
    };

    /** Three passes across every tongue, back to front, so neighbouring flames merge into one body of fire. */
    const LAYERS: [number, number, string, string][] = [
      [1, 1, "rgba(118, 20, 28, 0.9)", "rgba(156, 38, 22, 0.9)"],
      [0.66, 0.74, "rgba(206, 82, 20, 0.9)", "rgba(234, 110, 26, 0.92)"],
      [0.36, 0.44, "rgba(242, 170, 74, 0.92)", "rgba(252, 210, 132, 0.94)"],
    ];
    const drawFire = () => {
      const base = hearth;
      const top = Math.min(0.3 * H, 330);
      for (const [sw, sh, dark, light] of LAYERS) {
        for (const tg of tongues) {
          const rel = Math.abs(tg.x / W - 0.5) * 2; // 0 under the words, 1 at the walls
          const env = 0.4 + 0.6 * Math.pow(rel, 1.6);
          const lick = 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(t * tg.sp + tg.ph)) * (0.7 + 0.3 * Math.sin(t * tg.sp * 2.3 + tg.ph * 1.7));
          const hh = top * env * tg.k * lick * sh;
          const w = tg.w * sw;
          const sway = Math.sin(t * 1.4 + tg.ph) * tg.w * 0.22 + Math.sin(t * 3.1 + tg.ph * 2) * tg.w * 0.06;
          const sx = tg.x + sway * 0.1;
          ctx.fillStyle = dark;
          ctx.beginPath();
          ctx.moveTo(tg.x - w / 2, base);
          ctx.lineTo(tg.x - w * 0.5 + sway * 0.2, base - hh * 0.3);
          ctx.lineTo(tg.x - w * 0.28 + sway * 0.6, base - hh * 0.66);
          ctx.lineTo(tg.x + sway, base - hh);
          ctx.lineTo(sx, base);
          ctx.fill();
          ctx.fillStyle = light;
          ctx.beginPath();
          ctx.moveTo(sx, base);
          ctx.lineTo(tg.x + sway, base - hh);
          ctx.lineTo(tg.x + w * 0.26 + sway * 0.7, base - hh * 0.6);
          ctx.lineTo(tg.x + w * 0.5 + sway * 0.25, base - hh * 0.28);
          ctx.lineTo(tg.x + w / 2, base);
          ctx.fill();
        }
      }
    };

    const step = (dt: number) => {
      const w = weatherRef.current;
      carry += EMBERS_PER_S[w] * dt;
      while (carry >= 1) {
        carry -= 1;
        spawnEmber(w === "fire");
      }
      for (let i = emitters.length - 1; i >= 0; i--) {
        const e = emitters[i];
        const p = (t - e.t0) / e.dur;
        if (p >= 1) {
          emitters.splice(i, 1);
          continue;
        }
        // The burn edge climbs the name; embers and flecks leave from it.
        e.acc += 70 * dt;
        while (e.acc >= 1) {
          e.acc -= 1;
          const x = rand(e.rect.x, e.rect.x + e.rect.w);
          const y = e.rect.y + e.rect.h * (1 - p) + rand(-6, 6);
          if (Math.random() < 0.55) {
            spawnEmber(false, x, y);
            const q = ps[ps.length - 1];
            if (q) {
              q.life = rand(1.4, 2.6);
              q.vy = -rand(40, 90);
              q.size = rand(6, 12);
            }
          } else if (ps.length < MAX) {
            ps.push({ k: 2, x, y, vx: rand(-12, 12), vy: -rand(18, 45), age: 0, life: rand(1.6, 3), size: rand(1.4, 3), ph: rand(0, 6.3), full: false });
          }
        }
      }
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.age += dt;
        if (p.age >= p.life) {
          ps[i] = ps[ps.length - 1];
          ps.pop();
          continue;
        }
        if (p.k === 1) {
          p.vx *= 1 - 2.2 * dt;
          p.vy = p.vy * (1 - 2.2 * dt) + 38 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        } else {
          p.x += (p.vx + Math.sin(t * 1.1 + p.ph) * 10) * dt;
          p.y += p.vy * dt;
        }
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      if (weatherRef.current === "fire") drawFire();
      for (const p of ps) {
        const u = p.age / p.life;
        let a = Math.min(1, u / 0.15) * (u > 0.55 ? 1 - (u - 0.55) / 0.45 : 1);
        if (p.k === 1) {
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = a * 0.55;
          ctx.fillStyle = "rgb(233, 228, 216)";
          ctx.fillRect(p.x, p.y, p.size, p.size);
        } else if (p.k === 2) {
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = a * 0.6;
          ctx.fillStyle = "rgb(150, 140, 128)";
          ctx.fillRect(p.x, p.y, p.size, p.size * 0.7);
        } else {
          // The fire's embers go nearly dark crossing the block where the words sit.
          if (p.full && p.y < hearth - 0.1 * H && p.x > W * 0.12 && p.x < W * 0.88) a *= 0.12;
          a *= 0.75 + 0.25 * Math.sin(t * 9 + p.ph);
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = a * 0.85;
          const s = p.size;
          ctx.drawImage(sprite, p.x - s / 2, p.y - s / 2, s, s);
        }
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    };

    const frame = (now: number) => {
      // 60 fps is all a mirrored TV shows; on a 120 Hz laptop panel, skip every other frame.
      if (now - last < 14) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      step(dt);
      draw();
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (raf || still || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };

    /** Reduced motion: the same composition, held. Embers placed mid-rise, the fire at one instant. */
    const stillFrame = () => {
      ps.length = 0;
      const w = weatherRef.current;
      const n = Math.round(EMBERS_PER_S[w] * 3.5);
      for (let i = 0; i < n; i++) {
        spawnEmber(w === "fire");
        const p = ps[ps.length - 1];
        if (p) {
          p.age = p.life * rand(0.2, 0.5);
          p.y += p.vy * p.age;
        }
      }
      t = 1.3;
      draw();
    };

    layout();
    relayout.current = layout;
    const ro = new ResizeObserver(() => {
      layout();
      if (still) stillFrame();
    });
    ro.observe(canvas);
    const off = onBurst(apply);
    const vis = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", vis);
    canvas.addEventListener("atmo-still", stillFrame);
    if (still) stillFrame();
    else {
      // A room that walks in mid-game sees embers already in the air, not the first one leaving the floor.
      for (let i = 0; i < 6 * 60; i++) step(1 / 60);
      start();
    }
    return () => {
      stop();
      ro.disconnect();
      off();
      document.removeEventListener("visibilitychange", vis);
      canvas.removeEventListener("atmo-still", stillFrame);
    };
  }, []);

  // A new stage can move the hearth; reduced motion also repaints its still frame.
  useEffect(() => {
    relayout.current();
    if (stillness()) ref.current?.dispatchEvent(new Event("atmo-still"));
  }, [weather]);

  return <canvas ref={ref} className={className} aria-hidden />;
}
