/**
 * The film's timetable. Every time is in screens scrolled from the film's own top edge: at 1 the
 * visitor has scrolled one screen height into it.
 */
export const FILM = {
  end: 4.35,
  /** Upload: the tilted statement lies flat, and the headline leaves. */
  flatten: [0, 0.95],
  headlineLeaves: [0.04, 0.42],
  check: [1, 2.05],
  sort: [2.12, 2.92],
  see: [3, 4.1],
  /** The names under the bars of the last picture. */
  labels: [4.02, 4.27],
  barPressableFrom: 4.05,
  /** The rail's four parts (Upload, Check, Sort, See): where each starts and ends. */
  railFrom: [0, 1, 2.12, 3],
  railTo: [1, 2.12, 3, 4.1],
  /** Where a press on a part of the rail takes the visitor: just inside that part. */
  jumpTo: [0, 1.03, 2.15, 3.03],
  /**
   * Where a visitor who was reading a step on the plain page is put when the film takes over:
   * the first moment that step's words are whole, and the words of the step before are gone.
   * (Just inside the step, the last step's words are still fading and its own have not come.)
   */
  readFrom: [0, 1.03, 2.42, 3.42],
} as const;

/** The steps of the check, as fractions of `FILM.check`. */
export const CHECK = { heldFrom: 0.44, heldTo: 0.7, countDoneAt: 0.95, matchedFrom: 0.93 } as const;

/**
 * The background canvas (silk.ts). Its light starts a quarter green, is half green once the
 * payments are being sorted and nearly all green as the money is counted: `green[i]` holds until
 * the film is past `greenFrom[i]` screens. It closes on a new green, and on the alarm of the held
 * row, by 1 - 1/e of the gap every `greenEase` and `alarmEase` ms.
 */
export const SILK = { greenFrom: [2.2, 3.3], green: [0.25, 0.5, 0.9], greenEase: 325, alarmEase: 130 } as const;

/** How many screens of scrolling each pinned part of the page takes. */
export const PINS = { film: 4.35, months: 2, ending: 1.3 } as const;

/** A pinned part longer than this many screens offers Skip. */
export const SKIP_LONGER_THAN = 1.5;

const clamp01 = (x: number): number => (x > 0 ? (x < 1 ? x : 1) : 0);

/** How far `x` is on the way from `a` to `b`, held between 0 and 1. A step when they are equal. */
export function seg(x: number, a: number, b: number): number {
  if (a === b) return x >= a ? 1 : 0;
  return clamp01((x - a) / (b - a));
}

/** Slow at both ends: x*x*(3-2x), with x held between 0 and 1. */
export function smooth(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/** Fast first, then settling: 1-(1-x)^4, with x held between 0 and 1. */
export function easeOut(x: number): number {
  const t = clamp01(x);
  return 1 - (1 - t) ** 4;
}
