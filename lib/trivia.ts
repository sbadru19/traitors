/**
 * The Trivia Sprint: question shape, timing, scoring, and the draw from the category bank in
 * lib/trivia-bank.ts. Each question has a unique id, exactly four answers, and `correct` as the
 * index (0 to 3) of the right one.
 */
import { TRIVIA_BANK, TRIVIA_CATEGORIES } from "./trivia-bank";

export interface TriviaQuestion {
  id: string;
  q: string;
  answers: [string, string, string, string];
  correct: number;
}

export const TRIVIA_SECONDS = 15;
export const TRIVIA_GRACE_MS = 1500;

export function triviaScore(correct: boolean, ms: number): number {
  if (!correct) return 0;
  const limit = TRIVIA_SECONDS * 1000;
  const t = Math.min(limit, Math.max(0, ms));
  return Math.max(500, Math.round(1000 * (1 - t / limit)));
}

/**
 * This sprint's questions: `n` drawn from the chosen categories, balanced across them, in a random
 * order. No category chosen (or none that exists) draws from the whole bank.
 */
export function drawTrivia(categories: string[], rng: () => number, n = 10): TriviaQuestion[] {
  const ids = new Set(categories.filter((c) => TRIVIA_CATEGORIES.some((x) => x.id === c)));
  const chosen = ids.size ? [...ids] : TRIVIA_CATEGORIES.map((c) => c.id);
  const shuffle = <T,>(a: T[]) => {
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };
  // Round-robin over the categories, each in its own shuffled order, so three categories give
  // four, three, and three questions rather than a lucky seven from one.
  const piles = shuffle(chosen).map((c) => shuffle(TRIVIA_BANK.filter((q) => q.category === c)));
  const out: TriviaQuestion[] = [];
  for (let i = 0; out.length < n && piles.some((p) => p.length); i++) {
    const pile = piles[i % piles.length];
    const q = pile.shift();
    if (q) out.push({ id: q.id, q: q.q, answers: q.answers, correct: q.correct });
  }
  return shuffle(out);
}
