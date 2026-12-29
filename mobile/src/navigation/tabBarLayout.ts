/**
 * Geometry of the floating tab pill, as plain numbers. FloatingTabBar draws from it, AppTabs
 * provides the height it covers to every screen (useTabBarSpace), and Toast uses it to sit above
 * the pill from outside the navigator. The bar is the pill with "+" as its own round button on the
 * right. Design: docs/superpowers/specs/2026-12-29-phone-bottom-bar-design.md.
 */
export const PILL_HEIGHT = 60;
export const PILL_SIDE_GAP = 14;
// The widest the pill, the gap and "+" get together.
export const PILL_MAX_WIDTH = 480;
export const PILL_MIN_BOTTOM_GAP = 12;
// How far the pill reaches down into the home-indicator area: 28 pt up on the usual 34 pt inset.
export const PILL_HOME_INDICATOR_OVERLAP = 6;
export const PLUS_SIZE = 56;
// Between the pill and "+".
export const PLUS_GAP = 8;
export const TAB_LABEL_MAX_SCALE = 1.3;
// How far the open tab's name shrinks to fit before it would be cut off.
export const TAB_LABEL_MIN_SCALE = 0.7;
// Room between the last row of a list and the top of the pill.
export const TAB_BAR_CLEARANCE = 12;
export const PILL_HIDE_MS = 200;
export const TAB_OPEN_MS = 260;
// Inside the pill, on every side of the tabs.
export const PILL_INSET = 6;
export const TAB_MIN_WIDTH = 44;
// Inside the open tab, on each side of its icon and name, and between the two.
export const TAB_OPEN_PAD = 10;
export const TAB_ICON_SIZE = 22;
export const TAB_ICON_GAP = 6;

export function pillBottomGap(insetBottom: number): number {
  return Math.max(insetBottom - PILL_HOME_INDICATOR_OVERLAP, PILL_MIN_BOTTOM_GAP);
}

export function pillCoverHeight(insetBottom: number): number {
  return PILL_HEIGHT + pillBottomGap(insetBottom);
}

export function pillFrame(windowWidth: number, insetBottom: number) {
  const width = Math.min(windowWidth - 2 * PILL_SIDE_GAP, PILL_MAX_WIDTH);
  return { left: (windowWidth - width) / 2, width, bottom: pillBottomGap(insetBottom), height: PILL_HEIGHT };
}

/** The pill alone: the bar without the gap and "+". */
export function pillWidth(windowWidth: number): number {
  return pillFrame(windowWidth, 0).width - PLUS_GAP - PLUS_SIZE;
}

/** How far down the bar goes to be out of sight, its shadow included. */
export function barTravel(insetBottom: number): number {
  return pillCoverHeight(insetBottom) + 16;
}

/**
 * How wide the open tab and the others are in a pill this wide. The open one takes what its icon and
 * name need, but never so much that another tab falls under 44 pt. When even the name at its
 * smallest (`minimumFontScale`) would not fit beside the icon, the icon goes and the name stays.
 * With no tab open (the Import page) all four are equal. The name's width is an estimate, a little
 * generous; the label itself shrinks to fit, so a wrong guess costs a few points of space, not text.
 */
export function tabWidths(pill: number, openLabel: string | null, fontScale: number) {
  const inside = pill - 2 * PILL_INSET;
  if (openLabel === null) return { open: inside / 4, closed: inside / 4, iconWithName: true };
  const name = (openLabel.length * 6.4 + 6) * Math.min(Math.max(fontScale, 1), TAB_LABEL_MAX_SCALE);
  const icon = TAB_ICON_SIZE + TAB_ICON_GAP;
  const most = inside - 3 * TAB_MIN_WIDTH;
  const open = Math.min(Math.max(2 * TAB_OPEN_PAD + icon + name, 80), most);
  const iconWithName = open - 2 * TAB_OPEN_PAD - icon >= name * TAB_LABEL_MIN_SCALE;
  return { open, closed: (inside - open) / 3, iconWithName };
}

export function pillHideDuration(reducedMotion: boolean): number {
  return reducedMotion ? 0 : PILL_HIDE_MS;
}
