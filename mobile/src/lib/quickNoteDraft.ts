import type { PaidWith } from '../api/endpoints';
import { safeStorage } from './safeStorage';

/**
 * The half-typed quick note, kept so a line survives closing the app or a save that failed.
 *
 * It lives in the phone's encrypted store (safeStorage), because what a person paid for is theirs.
 * It belongs to the account that typed it: AuthContext clears it whenever a session ends, so the
 * next person to sign in on this phone is never offered it.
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

/** Blank text removes the draft. */
export async function saveDraft(text: string, paidWith: PaidWith): Promise<void> {
  if (!text.trim()) return clearDraft();
  let kept = text.slice(0, DRAFT_MAX_TEXT);
  // Never half of a character that takes two units.
  const last = kept.charCodeAt(kept.length - 1);
  if (kept.length < text.length && last >= 0xd800 && last <= 0xdbff) kept = kept.slice(0, -1);
  await safeStorage.setItem(KEY, JSON.stringify({ text: kept, paidWith }));
}

export function clearDraft(): Promise<void> {
  return safeStorage.removeItem(KEY);
}
