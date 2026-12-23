import type { LayoutMode } from './mode';

/**
 * The size the film's stage is drawn at, as a share of full size.
 *
 * - floor: the film is never drawn smaller than this. Below it the page stays plain.
 * - minText, minSheetText: the smallest text, in px, that counts as readable on the page and on
 *   the statement. The probe uses them; they are here so the browser checks use the same numbers.
 * - step, halvings: how the search moves (see `findScale`).
 */
export const FIT = { floor: 0.85, minText: 10.9, minSheetText: 9.5, step: 0.02, halvings: 4 } as const;

/** What the page answers when asked about one size: does the film fit, and can its text be read. */
export interface Probe {
  fits: boolean;
  readable: boolean;
}

/** The first size to try: full size, or less on a screen narrower than the layout was drawn for. */
export function startScale(mode: LayoutMode, width: number): number {
  if (mode.oneColumn) return Math.min(1, width / 320);
  if (mode.compact) return Math.min(1, width / 620);
  return 1;
}

/**
 * The size to draw the film at, or 0 for "stay plain".
 *
 * Starts at `k0`. If the film does not fit there but fits at the floor, the gap between the two
 * is halved `FIT.halvings` times to find the largest size that fits. From that size the search
 * steps down by `FIT.step` and takes the first size that fits and can be read, the floor last.
 * It steps down rather than stopping because a smaller stage can be readable where a larger one
 * is not: its rows get taller and the larger type comes back.
 *
 * Each call of `probe` lays the page out again, so no size is asked about twice.
 */
export function findScale(k0: number, probe: (k: number) => Probe): number {
  if (!(k0 >= FIT.floor)) return 0;

  const answers = new Map<number, Probe>();
  const ask = (k: number): Probe => {
    let answer = answers.get(k);
    if (!answer) {
      answer = probe(k);
      answers.set(k, answer);
    }
    return answer;
  };
  const good = (k: number): boolean => {
    const answer = ask(k);
    return answer.fits && answer.readable;
  };

  if (good(k0)) return k0;

  let largest = k0;
  if (!ask(k0).fits) {
    if (!ask(FIT.floor).fits) return 0;
    let fitsAt: number = FIT.floor;
    let tooBigAt = k0;
    for (let i = 0; i < FIT.halvings; i += 1) {
      const middle = (fitsAt + tooBigAt) / 2;
      if (ask(middle).fits) fitsAt = middle;
      else tooBigAt = middle;
    }
    largest = fitsAt;
  }

  // Counted in whole steps from the largest size, so the sizes do not drift as they would if
  // 0.02 were taken away again and again.
  for (let i = 0; ; i += 1) {
    const k = largest - i * FIT.step;
    if (k <= FIT.floor + 1e-9) break;
    if (good(k)) return k;
  }
  return good(FIT.floor) ? FIT.floor : 0;
}
