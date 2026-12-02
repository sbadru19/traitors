/**
 * A tiny bus from the TV's stage components to its one particle canvas. A stage says where on the
 * screen something happened (a slate landed, a name started to burn); the canvas draws the dust or
 * the embers. Rects are viewport pixels, straight from getBoundingClientRect.
 */
export type Rect = { x: number; y: number; w: number; h: number };
export type Burst =
  | { kind: "dust"; rect: Rect } // chalk dust shaken off a slate as it lands
  | { kind: "puff"; rect: Rect } // a wider chalk cloud under a title
  | { kind: "ash"; rect: Rect; ms: number }; // embers and ash rising off a burning name, bottom to top

const subs = new Set<(b: Burst) => void>();

export function burst(b: Burst) {
  subs.forEach((f) => f(b));
}

export function onBurst(f: (b: Burst) => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export const rectOf = (el: Element | null): Rect | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};

/** True when the room has asked for stillness. Read at the moment of use, so a settings change applies. */
export const stillness = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
