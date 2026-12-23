/**
 * The one animation loop of the home page.
 *
 * Each frame it reads how far the page is scrolled and hands on a value that trails it a little,
 * so the film glides instead of stepping with the wheel. The page keeps its own native
 * scrolling: nothing here listens for scroll events or moves the page.
 */

/** Everything the loop needs from the browser, so a test can stand in for it. */
export interface Clock {
  now(): number;
  raf(cb: (t: number) => void): number;
  caf(id: number): void;
  scrollY(): number;
}

export const LOOP = {
  /** The longest step a frame may take, in ms. A tab left in the background comes back gently. */
  maxDt: 50,
  /** How quickly the value closes on the real scroll: 1 - 1/e of the gap every this many ms. */
  ease: 85,
  /** Within this many px the value lands on the real scroll, so the film comes to rest. */
  snap: 0.3,
  /** The step given to the first frame, which has no earlier frame to measure from. */
  firstDt: 16,
} as const;

export interface Frame {
  /** The scroll position to draw, in px: trailing the real one, and equal to it at rest. */
  y: number;
  /** Time since the last frame in ms, never more than `LOOP.maxDt`. */
  dt: number;
  /** The frame's own time, as the browser gave it. */
  t: number;
}

export interface Loop {
  start(): void;
  stop(): void;
  running(): boolean;
}

/**
 * `origin` says, each frame, where on the page the thing being drawn starts, in px. What trails
 * is the scroll position measured from there, not from the top of the page. So when something
 * opens or closes above (an offer strip that arrives late) and the browser moves the page by as
 * much to keep the visitor's place, nothing is taken for scrolling and nothing glides. Before
 * this the film took the strip's height for 40px of scrolling: seen in both engines, the
 * statement slid 18px and back.
 */
export function createLoop(clock: Clock, frame: (f: Frame) => void, origin: () => number = () => 0): Loop {
  let request: number | null = null;
  let last: number | null = null;
  /** The trailing scroll position, measured from the origin. */
  let from = 0;

  const tick = (t: number) => {
    // The next frame is asked for first, so one frame that throws does not end the film.
    request = clock.raf(tick);
    const dt = last === null ? LOOP.firstDt : Math.min(LOOP.maxDt, Math.max(0, t - last));
    last = t;
    const base = origin();
    const real = clock.scrollY() - base;
    from = Math.abs(real - from) < LOOP.snap ? real : from + (real - from) * (1 - Math.exp(-dt / LOOP.ease));
    frame({ y: from + base, dt, t });
  };

  return {
    start() {
      if (request !== null) return;
      last = null;
      from = clock.scrollY() - origin();
      request = clock.raf(tick);
    },
    stop() {
      if (request !== null) clock.caf(request);
      request = null;
    },
    running: () => request !== null,
  };
}
