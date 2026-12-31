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

export interface QuickNoteDraft { text: string; paidWith: PaidWith }

/** null when nothing is kept, or what is kept is not a draft. */
export async function loadDraft(): Promise<QuickNoteDraft | null> {
  const raw = await safeStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { text, paidWith } = value as { text?: unknown; paidWith?: unknown };
    if (typeof text !== 'string' || !text.trim()) return null;
    if (paidWith !== 'BANK' && paidWith !== 'CASH') return null;
    return { text, paidWith };
  } catch {
    return null;
  }
}

/** Blank text removes the draft, and only the draft. */
export async function saveDraft(text: string, paidWith: PaidWith): Promise<void> {
  if (!text.trim()) return safeStorage.removeItem(KEY);
  let kept = text.slice(0, DRAFT_MAX_TEXT);
  // Never half of a character that takes two units.
  const last = kept.charCodeAt(kept.length - 1);
  if (kept.length < text.length && last >= 0xd800 && last <= 0xdbff) kept = kept.slice(0, -1);
  await safeStorage.setItem(KEY, JSON.stringify({ text: kept, paidWith }));
}

/**
 * Lines that have left the box and are not notes yet: on their way to the server, or refused. Each is kept
 * with the key it was sent under, so sending it again later is the same save and never a second note, and
 * with the day it was typed, so a line sent a day late is still dated the day it was typed.
 *
 * Each has a place of its own in the store, because together they could pass what a phone takes in one
 * value. The typing screen lets no more than `UNSENT_MAX` wait at once. There are twice as many places,
 * because the screen counts only the lines it knows of: as it opens, before the kept lines have been read,
 * it can take up to that many new ones on top of the ones already kept. So none is ever left out.
 */
export const UNSENT_MAX = 3;
const UNSENT_PLACES = UNSENT_MAX * 2;
const UNSENT_KEYS = Array.from({ length: UNSENT_PLACES }, (_, slot) => `quick_note_unsent_${slot}`);

export interface UnsentNote { key: string; line: string; paidWith: PaidWith; noteDate: string }

function asUnsent(raw: string | null): UnsentNote | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { key, line, paidWith, noteDate } = value as Record<string, unknown>;
    if (typeof key !== 'string' || !key.trim()) return null;
    if (typeof line !== 'string' || !line.trim() || line.length > DRAFT_MAX_TEXT) return null;
    if (paidWith !== 'BANK' && paidWith !== 'CASH') return null;
    if (typeof noteDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(noteDate)) return null;
    return { key, line, paidWith, noteDate };
  } catch {
    return null;
  }
}

/** Oldest first. Anything stored that is not such a line is left out. */
export async function loadUnsent(): Promise<UnsentNote[]> {
  const kept = await Promise.all(UNSENT_KEYS.map(async (slot) => asUnsent(await safeStorage.getItem(slot))));
  return kept.filter((line): line is UnsentNote => line !== null);
}

/** Keeps these lines and forgets any other. */
export async function saveUnsent(lines: UnsentNote[]): Promise<void> {
  await Promise.all(UNSENT_KEYS.map((slot, at) => {
    const line = lines[at];
    if (!line) return safeStorage.removeItem(slot);
    const { key, paidWith, noteDate } = line;
    return safeStorage.setItem(slot, JSON.stringify({ key, line: line.line, paidWith, noteDate }));
  }));
}

/**
 * Forgets the one line sent under this key, once the server has it. It only ever takes away, so it is safe
 * after the typing screen has closed or the session has ended: it can never put a line back.
 */
export async function forgetUnsent(key: string): Promise<void> {
  await Promise.all(UNSENT_KEYS.map(async (slot) => {
    if (asUnsent(await safeStorage.getItem(slot))?.key === key) await safeStorage.removeItem(slot);
  }));
}

/** Forgets the half-typed note and every line that is not a note yet. */
export async function clearDraft(): Promise<void> {
  await Promise.all([KEY, ...UNSENT_KEYS].map((key) => safeStorage.removeItem(key)));
}
