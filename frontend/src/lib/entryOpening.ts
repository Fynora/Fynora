/** What the way into the app needs from the page it starts on. See components/EntryOpening.tsx. */
export interface Entry {
  /** The code that was accepted, and where each of its boxes is in the window. */
  digits: string;
  boxes: { left: number; top: number; width: number; height: number }[];
  /** The person's first name, if there is one to show. */
  name: string | null;
  /** The quick version without words: for someone coming back, or after trouble with a code. */
  short: boolean;
  /** Opens the app. Called once, when the page is covered, or at once if nothing can play. */
  go: () => void;
}

let play: ((entry: Entry) => void) | null = null;

/** For EntryOpening alone: it is what plays. Returns how to take it away again. */
export function onEntry(player: (entry: Entry) => void): () => void {
  play = player;
  return () => { if (play === player) play = null; };
}

/** Plays the way in, then the app is open. Straight in when nobody would see it. */
export function playEntry(entry: Entry): void {
  if (play && !document.hidden && entry.boxes.length > 0) play(entry);
  else entry.go();
}

/* The Fynora mark in its own 100-unit drawing (components/BrandMark.tsx). `scale` is window pixels
   per unit and (x, y) is where the middle of the F's upright sits in the window. */
const UPRIGHT = { x: 38.5, y: 50 };
export interface Place { scale: number; x: number; y: number }

const at = ({ scale, x, y }: Place) => (ux: number, uy: number) =>
  `${round(x + (ux - UPRIGHT.x) * scale)} ${round(y + (uy - UPRIGHT.y) * scale)}`;
const round = (n: number) => Math.round(n * 100) / 100;

/** The mark's square. */
export function squarePath(place: Place): string {
  const p = at(place);
  const r = `${round(22 * place.scale)} ${round(22 * place.scale)} 0 0 1`;
  return `M${p(26, 4)}L${p(74, 4)}A${r} ${p(96, 26)}L${p(96, 74)}A${r} ${p(74, 96)}L${p(26, 96)}A${r} ${p(4, 74)}L${p(4, 26)}A${r} ${p(26, 4)}Z`;
}

/**
 * The F as one outline, part drawn: each of its three strokes from 0 to 1. One outline and not three
 * rectangles, because it is a hole and overlapping shapes would fill each other in again.
 */
export function letterPath(place: Place, upright = 1, top = 1, middle = 1): string {
  const p = at(place);
  const arc = (r: number) => `A${round(r * place.scale)} ${round(r * place.scale)} 0 0 1`;
  const foot = 26 + Math.max(middle > 0 ? 40 : top > 0 ? 17 : 1, 48 * upright);
  const r = Math.min(4, (foot - 26) / 2);
  // An arm's corners shrink with it, so a short arm has no kink.
  const arm = (from: number, to: number, length: number) => {
    if (length <= 0) return '';
    const c = Math.min(4, length);
    return `L${p(45, from)}L${p(45 + length - c, from)}${arc(c)} ${p(45 + length, from + c)}L${p(45 + length, to - c)}${arc(c)} ${p(45 + length - c, to)}L${p(45, to)}`;
  };
  const topRight = top > 0 ? arm(26, 39, 21 * top) : `L${p(45 - r, 26)}${arc(r)} ${p(45, 26 + r)}`;
  return `M${p(32 + r, 26)}${topRight}${arm(50, 62, 12 * middle)}L${p(45, foot - r)}${arc(r)} ${p(45 - r, foot)}L${p(32 + r, foot)}${arc(r)} ${p(32, foot - r)}L${p(32, 26 + r)}${arc(r)} ${p(32 + r, 26)}Z`;
}

/** The scale at which the F's upright alone is larger than the window. */
export function throughScale(width: number, height: number): number {
  return Math.max(width / 12, height / 40) * 1.15;
}
