/**
 * Where the visitor was when the home page was last hidden with the film showing, for the page
 * that loads in its place.
 *
 * A reload puts the page back at the height it was left at, and the page that loads is the plain
 * one, which is shorter than the film: the same height is another section. The film's own note
 * for Back (`left` in index.ts) is in memory and does not outlive the page. So this note is
 * written into the page's own entry in the browser's history, which a reload keeps and which
 * goes when the tab does.
 *
 * It is not written to the browser's storage, and no cookie is set: the Cookie Policy lists
 * every value kept there, and this is not one of them.
 *
 * The note says which page wrote it (the moment that page was opened). Only a note from another
 * page is used: one this same page wrote is about a visit that is still going on.
 */

/** The name the note has in the history entry's state. */
export const NOTE_KEY = 'homeFilmLeft';

/** The part of the page the visitor was reading, without the element itself (see `Reading`). */
export interface NotedReading {
  id: string;
  n: number;
  tag: string;
  top: number;
  height: number;
  head: number | null;
}

export type NotedPlace = { at: 'film'; u: number; step: 0 | 1 | 2 | 3 } | { at: 'below'; past: number; by: NotedReading | null };

export interface Noted {
  /** How far the page was scrolled, in px. */
  y: number;
  place: NotedPlace;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The moment this page was opened: what tells one page's note from another's. */
const thisPage = (): number => performance.timeOrigin;

function readReading(raw: unknown): NotedReading | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const { id, n, tag, top, height, head } = raw;
  if (typeof id !== 'string' || typeof tag !== 'string') return undefined;
  if (!isNumber(n) || !Number.isInteger(n) || n < 0 || !isNumber(top) || !isNumber(height)) return undefined;
  if (head !== null && !isNumber(head)) return undefined;
  return { id, n, tag, top, height, head };
}

/** The note in what was found in the history entry, or null for anything that is not one. */
function read(raw: unknown): Noted | null {
  if (!isRecord(raw) || !isRecord(raw.place)) return null;
  if (!isNumber(raw.from) || raw.from === thisPage()) return null;
  if (!isNumber(raw.y) || raw.y <= 0) return null;
  const place = raw.place;
  if (place.at === 'film') {
    if (!isNumber(place.u) || (place.step !== 0 && place.step !== 1 && place.step !== 2 && place.step !== 3)) return null;
    return { y: raw.y, place: { at: 'film', u: place.u, step: place.step } };
  }
  if (place.at === 'below') {
    const by = readReading(place.by);
    if (!isNumber(place.past) || by === undefined) return null;
    return { y: raw.y, place: { at: 'below', past: place.past, by } };
  }
  return null;
}

/**
 * Writes the note into this page's history entry, or with null takes it out. Whatever else the
 * entry holds (the router's own values) is left as it is. A browser that refuses costs the
 * visitor nothing but the note.
 */
export function writeNote(note: Noted | null): void {
  try {
    const state: unknown = window.history.state;
    // A state that is not a plain record is someone else's: it is left alone.
    if (state !== null && state !== undefined && !isRecord(state)) return;
    const held = isRecord(state) ? state : {};
    if (!note && !(NOTE_KEY in held)) return;
    const next: Record<string, unknown> = { ...held };
    if (note) next[NOTE_KEY] = { from: thisPage(), y: note.y, place: note.place };
    else delete next[NOTE_KEY];
    window.history.replaceState(next, '');
  } catch {
    // Nothing is written.
  }
}

/**
 * The note another page left in this history entry, taken out of the entry: it is used once, by
 * the start that takes it or by none. Null when there is none, or when it is not a note at all.
 */
export function takeNote(): Noted | null {
  try {
    const state: unknown = window.history.state;
    if (!isRecord(state) || !(NOTE_KEY in state)) return null;
    const raw = state[NOTE_KEY];
    const next: Record<string, unknown> = { ...state };
    delete next[NOTE_KEY];
    window.history.replaceState(next, '');
    return read(raw);
  } catch {
    return null;
  }
}
