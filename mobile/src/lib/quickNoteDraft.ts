import type { PaidWith } from '../api/endpoints';
import { safeStorage } from './safeStorage';

/**
 * The half-typed quick note, and the lines saved from it that are not notes yet, kept so nothing typed is
 * lost to closing the app or to a save that failed.
 *
 * They live in the phone's encrypted store (safeStorage), because what a person paid for is theirs.
 * They belong to the account that typed them: AuthContext clears them whenever a session ends, so the
 * next person to sign in on this phone is never offered them.
 */
const KEY = 'quick_note_draft';

/**
 * The most that is kept. The phone's store is meant for small values and some iPhones have refused
 * ones above roughly 2,048 bytes; 500 units is at most 1,500 bytes, whatever the script.
 */
export const DRAFT_MAX_TEXT = 500;

/**
 * Kept with a half-typed line that "Edit" gave back from a save that failed: the key it was sent under and
 * the day it was typed, and whether it has been changed since. Without them, closing the screen before
 * saving again would send the line under a new key, and a note its first sending made (answer never
 * arrived) would be made a second time.
 */
export interface GivenBack { key: string; noteDate: string; changed: boolean }

export interface QuickNoteDraft { text: string; paidWith: PaidWith; given?: GivenBack }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function asGivenBack(value: unknown): GivenBack | null {
  if (typeof value !== 'object' || value === null) return null;
  const { key, noteDate, changed } = value as Record<string, unknown>;
  if (typeof key !== 'string' || !key.trim()) return null;
  if (typeof noteDate !== 'string' || !DAY.test(noteDate)) return null;
  if (typeof changed !== 'boolean') return null;
  return { key, noteDate, changed };
}

/** null when nothing is kept, or what is kept is not a draft. */
export async function loadDraft(): Promise<QuickNoteDraft | null> {
  const raw = await safeStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { text, paidWith, given } = value as { text?: unknown; paidWith?: unknown; given?: unknown };
    if (typeof text !== 'string' || !text.trim()) return null;
    if (paidWith !== 'BANK' && paidWith !== 'CASH') return null;
    const from = asGivenBack(given);
    return from ? { text, paidWith, given: from } : { text, paidWith };
  } catch {
    return null;
  }
}

/** Blank text removes the draft, and only the draft. */
export async function saveDraft(text: string, paidWith: PaidWith, given?: GivenBack): Promise<void> {
  if (!text.trim()) return safeStorage.removeItem(KEY);
  let kept = text.slice(0, DRAFT_MAX_TEXT);
  // Never half of a character that takes two units.
  const last = kept.charCodeAt(kept.length - 1);
  if (kept.length < text.length && last >= 0xd800 && last <= 0xdbff) kept = kept.slice(0, -1);
  const from = given ? { given: { key: given.key, noteDate: given.noteDate, changed: given.changed } } : {};
  await safeStorage.setItem(KEY, JSON.stringify({ text: kept, paidWith, ...from }));
}

/**
 * Lines that have left the box and are not notes yet: on their way to the server, or refused. Each is kept
 * with the key it was sent under, so sending it again later is the same save and never a second note, and
 * with the day it was typed, so a line sent a day late is still dated the day it was typed.
 *
 * Each has a place of its own in the store, because together they could pass what a phone takes in one
 * value. A box takes no line until it has read the ones already kept, and lets no more than `UNSENT_MAX`
 * wait at once. There are twice as many places as that, because two boxes can hold lines at once: the
 * one in front of the app lock, and the typing screen left open underneath it.
 */
export const UNSENT_MAX = 3;
const UNSENT_PLACES = UNSENT_MAX * 2;
const UNSENT_KEYS = Array.from({ length: UNSENT_PLACES }, (_, slot) => `quick_note_unsent_${slot}`);

export interface UnsentNote {
  key: string; line: string; paidWith: PaidWith; noteDate: string;
  /**
   * True for a line that was given back by "Edit" and changed before it was saved again. It goes under the
   * key it had, so a note its first sending made, whose answer never arrived, is found and changed rather
   * than made a second time.
   */
  edited?: boolean;
}

function asUnsent(raw: string | null): UnsentNote | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { key, line, paidWith, noteDate, edited } = value as Record<string, unknown>;
    if (typeof key !== 'string' || !key.trim()) return null;
    if (typeof line !== 'string' || !line.trim() || line.length > DRAFT_MAX_TEXT) return null;
    if (paidWith !== 'BANK' && paidWith !== 'CASH') return null;
    if (typeof noteDate !== 'string' || !DAY.test(noteDate)) return null;
    return { key, line, paidWith, noteDate, ...(edited === true ? { edited: true } : {}) };
  } catch {
    return null;
  }
}

/**
 * One change to the kept lines at a time, whoever asks for it. The box in front of the app lock and the
 * typing screen underneath it can both be open, each with lines of its own, and a change reads the places
 * before it writes one: two at once could each miss what the other wrote.
 *
 * Only changes wait here. Reading the lines and clearing them at the end of a session do not: a store
 * that has gone silent under one change must not hold up a sign-in, or a screen that only wants to read.
 */
let turn: Promise<unknown> = Promise.resolve();
// How many times the lines have been cleared. A line being kept while they are cleared is not kept.
let cleared = 0;
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = turn.then(work, work);
  turn = done.catch(() => undefined);
  return done;
}

/** One place in the store: the line kept there, if it holds one, and when it came (a higher number is later). */
interface Place { slot: string; line: UnsentNote | null; at: number }

async function readPlaces(): Promise<Place[]> {
  return Promise.all(UNSENT_KEYS.map(async (slot) => {
    const raw = await safeStorage.getItem(slot);
    const line = asUnsent(raw);
    // A line kept before lines carried their order has none: it is older than any that does.
    let at = 0;
    if (line && raw) {
      const stored = (JSON.parse(raw) as { at?: unknown }).at;
      if (typeof stored === 'number' && Number.isFinite(stored)) at = stored;
    }
    return { slot, line, at };
  }));
}

/** Oldest first. Anything stored that is not such a line is left out. */
export async function loadUnsent(): Promise<UnsentNote[]> {
  const places = await readPlaces();
  // Equal only among lines that carry no order, and those stay as they are placed.
  return places
    .filter((place): place is Place & { line: UnsentNote } => place.line !== null)
    .sort((one, other) => one.at - other.at)
    .map((place) => place.line);
}

/**
 * Keeps this one line and leaves every other kept line as it is. Whoever keeps a line knows only its own:
 * the box in front of the app lock and the typing screen underneath can both be open, and a writer that
 * kept "these lines and no others" wiped a line the other had kept (a note that could not be sent from
 * in front of the lock was lost when the typing screen next saved one of its own).
 *
 * A line already kept under this key is written over where it is. So is the line kept under `inPlaceOf`,
 * for a line whose key has changed. Any other line takes a free place, after the ones already kept.
 * Answers false when the line was not kept: there is no free place, or the lines were cleared (a session
 * ended) while it was being kept. Nothing else is touched either way.
 */
export function keepUnsent(line: UnsentNote, inPlaceOf?: string): Promise<boolean> {
  const asked = cleared;
  return inTurn(async () => {
    const places = await readPlaces();
    if (asked !== cleared) return false;
    const under = (key: string) => places.find((place) => place.line?.key === key);
    const had = under(line.key) ?? (inPlaceOf === undefined ? undefined : under(inPlaceOf));
    const place = had ?? places.find((free) => free.line === null);
    if (!place) return false;
    const at = had ? had.at : Math.max(0, ...places.map((kept) => kept.at)) + 1;
    const { key, paidWith, noteDate } = line;
    const edited = line.edited === true ? { edited: true } : {};
    await safeStorage.setItem(place.slot, JSON.stringify({ key, line: line.line, paidWith, noteDate, ...edited, at }));
    if (asked === cleared) return true;
    // Cleared while this was being written: the write may have landed after the clearing.
    await safeStorage.removeItem(place.slot);
    return false;
  });
}

/**
 * Forgets the one line sent under this key, once the server has it. It only ever takes away, so it is safe
 * after the typing screen has closed or the session has ended: it can never put a line back.
 */
export function forgetUnsent(key: string): Promise<void> {
  return inTurn(async () => {
    const places = await readPlaces();
    await Promise.all(places.map((place) => (place.line?.key === key ? safeStorage.removeItem(place.slot) : undefined)));
  });
}

/**
 * Forgets the half-typed note and every line that is not a note yet. At once, whatever else is under way:
 * the end of a session and the next sign-in wait for this. A line that was being kept meanwhile is not
 * kept (see keepUnsent), so it cannot be there for the next person on this phone.
 */
export async function clearDraft(): Promise<void> {
  cleared += 1;
  await Promise.all([KEY, ...UNSENT_KEYS].map((key) => safeStorage.removeItem(key)));
}
