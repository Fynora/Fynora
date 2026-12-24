/**
 * Whether the film may have its background canvases.
 *
 * The canvases are optional at every step: the film is whole without them, on a still gradient
 * (home.css). They are drawn only with the film on and only where the browser has WebGL, and
 * they switch themselves off when their context is lost or when the device cannot draw them
 * smoothly.
 */

/**
 * The visitor's system draws pages in its own high-contrast colours, or asks for more contrast.
 * A canvas is decoration that goes behind the words: it is left out, and home.css hides it and
 * the still gradient under the same query, so the page's background is the one the visitor chose.
 */
export const HIGH_CONTRAST = '(forced-colors: active), (prefers-contrast: more)';

/** A device is too slow once `most` of its last `frames` frames each took over `over` ms. */
export const SLOW = { over: 50, frames: 120, most: 30 } as const;

export interface CanvasGate {
  film: boolean;
  /** False once the browser has been asked for a canvas and made none. */
  webgl: boolean;
  /** How many of the last 120 frames were late: see `createFrameWatch`. */
  slowFrames: number;
  contextLost: boolean;
}

export function canvasAllowed(gate: CanvasGate): boolean {
  return gate.film && gate.webgl && gate.slowFrames < SLOW.most && !gate.contextLost;
}

export interface FrameWatch {
  /** Takes the length of one more frame in ms, and says how many of the last 120 were late. */
  add(ms: number): number;
  reset(): void;
}

/** Remembers which of the last 120 frames were late. */
export function createFrameWatch(): FrameWatch {
  const late = new Uint8Array(SLOW.frames);
  let next = 0;
  let count = 0;
  return {
    add(ms) {
      const slow = ms > SLOW.over ? 1 : 0;
      count += slow - late[next];
      late[next] = slow;
      next = (next + 1) % SLOW.frames;
      return count;
    },
    reset() {
      late.fill(0);
      next = 0;
      count = 0;
    },
  };
}
