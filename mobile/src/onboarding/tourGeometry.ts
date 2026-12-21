export interface Rect { x: number; y: number; width: number; height: number }

/** How far the tour's ring sits outside the control it highlights, on every side. */
export const RING_PAD = 6;

/**
 * Where the ring goes inside the tour overlay: the target's window rectangle, made relative to the
 * overlay's own, then grown by `pad`. Both must come from measureInWindow in the SAME React Native
 * root -- on the New Architecture it is computed from the shadow tree, which does not know where a
 * native modal's separate Android window really starts. Null when there is nothing to ring.
 */
export function ringRect(target: Rect | null, origin: Rect | null, pad: number = RING_PAD): Rect | null {
  if (!target || !origin || target.width <= 0 || target.height <= 0) return null;
  return {
    x: target.x - origin.x - pad,
    y: target.y - origin.y - pad,
    width: target.width + 2 * pad,
    height: target.height + 2 * pad,
  };
}

type Measurable = { measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void };

/** A view's window rectangle, or null for no view or a result that is not a set of numbers. */
export function measureRect(node: Measurable | null): Promise<Rect | null> {
  if (!node) return Promise.resolve(null);
  return new Promise((resolve) => {
    node.measureInWindow((x, y, width, height) => {
      resolve([x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : null);
    });
  });
}
