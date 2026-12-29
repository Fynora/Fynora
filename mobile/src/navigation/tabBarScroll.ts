/**
 * How the bottom bar follows a page's scroll, as plain arithmetic. It runs on the UI thread, inside
 * the scroll event (TabScroll.tsx). Design: docs/superpowers/specs/2026-12-29-phone-bottom-bar-design.md.
 */

/** This close to the top of a page, the bar is always shown. */
export const TOP_ZONE = 24;
/** This close to the end of a page, the bar is always shown. */
export const END_ZONE = 4;
/** The page counts as stopped this long after its last scroll event; the bar then settles. */
export const SETTLE_AFTER_MS = 120;
export const SETTLE_MS = 400;

/**
 * One scroll event. `offset` is how far down the bar is (0 shown, `max` out of sight) and moves a
 * point for each point scrolled. `y` is where the page is, without the bounce past either end: the
 * next event's `lastY`. `show` means the bar must be fully shown here, whatever its offset.
 */
export function followScroll({ y, lastY, offset, end, max }: {
  y: number; lastY: number; offset: number; end: number; max: number;
}) {
  'worklet';
  const at = Math.max(0, Math.min(y, end));
  const show = at < TOP_ZONE || at > end - END_ZONE;
  return { y: at, show, offset: show ? offset : Math.max(0, Math.min(max, offset + at - lastY)) };
}

/** Where a bar left part way goes: away if more than half of it is gone, back up if not. */
export function settleTo(offset: number, max: number): number {
  'worklet';
  return offset > max / 2 ? max : 0;
}
