import type { PaidWith, QuickNote } from '../api/endpoints';
import { fromLocalDateString, toLocalDateString, withSep } from './format';

/**
 * Quick note: one typed line such as "250 chai", kept as a note. A note is never a payment, so
 * nothing here adds to, or reads from, any total.
 *
 * The limits are the server's (QuickNoteService). The phone applies them first so a line that
 * cannot be saved is known before it is sent.
 */
export const NOTE_MAX_AMOUNT = 99999999.99;
export const NOTE_MAX_WORDS = 140;
export type { PaidWith };

/** Digits, with commas only where a digit follows; then an optional decimal part. */
const NUMBER_RUN = /\d+(?:,\d+)*(?:\.\d+)?/;
/** 1,200 and 250,000 (groups of three), or 1,20,000 and 10,00,000 (the Indian way). */
const THOUSANDS = /^\d{1,3}(?:,\d{3})+$/;
const LAKHS = /^\d{1,2}(?:,\d{2})+,\d{3}$/;

/** The rupee mark, in the ways it is typed, when it ends the text before the number. */
const MARK_BEFORE_SIGN = /[₹₨]\s*$/;
const MARK_BEFORE_LETTERS = /(^|[^A-Za-z])(?:rs|inr)\.?\s*$/i;
/** ...and when it starts the text after the number. "rsvp" and "inria" are words, not the mark. */
const MARK_AFTER = /^\s*(?:[₹₨]|(?:rs|inr)\.?(?![A-Za-z]))/i;
/** "500/-" */
const SLASH_DASH_AFTER = /^\s*\/-/;
/** "2k": a k straight after the number, with no letter after it ("2kg" is two kilos). */
const THOUSAND_AFTER = /^k(?![A-Za-z])/i;
/** Punctuation left on either side of the hole where the number was. */
const PUNCTUATION_BEFORE = /[\s,;:\-–—/]+$/;
/** Touching the number it always goes ("250,chai"). After a space it goes only when it stands alone
 *  ("250 - chai"), so the point of "250 .net course" stays. */
const PUNCTUATION_TOUCHING_AFTER = /^[,.;:\-–—/]+/;
const PUNCTUATION_ALONE_AFTER = /^\s+[,.;:\-–—/]+(?=\s|$)/;

/**
 * The first number in the line is the amount; the rest is the words. null when the line has no
 * amount that can be saved: no number, 0, above the limit, more than two decimals, or a comma that
 * is not a thousands comma ("12,5" could be twelve and a half or 125, and a wrong amount is worse
 * than no amount).
 *
 * Only the digits 0-9 count. A line typed in other digits has no amount, rather than a guessed one.
 */
export function parseNoteLine(text: string): { amount: number; words: string } | null {
  const read = readLine(text);
  if (!read) return null;
  // Counted the way the server counts, so a character outside the basic plane is one, never two halves.
  const words = Array.from(read.words).slice(0, NOTE_MAX_WORDS).join('').trimEnd();
  return { amount: read.amount, words };
}

/**
 * Whether the words of a typed line are no longer than a note keeps. parseNoteLine cuts them there, which
 * suits a line read back from the phone's store; the typing screen asks this first, so that nothing a
 * person typed is dropped at a save without a word. True for a line that is not a note at all.
 */
export function noteLineFits(text: string): boolean {
  const read = readLine(text);
  return !read || Array.from(read.words).length <= NOTE_MAX_WORDS;
}

/** The amount, and all of the words however many. */
function readLine(text: string): { amount: number; words: string } | null {
  const found = NUMBER_RUN.exec(text);
  if (!found) return null;
  let start = found.index;
  let run = found[0];
  let after = text.slice(start + run.length);

  // ".5": a decimal point that opens the line or follows a space belongs to the number. One that
  // follows a letter ("Rs.250") does not.
  const leadingPoint = text[start - 1] === '.' && (start === 1 || /\s/.test(text[start - 2])) && /^\d+$/.test(run);
  if (leadingPoint) {
    start -= 1;
    run = `0.${run}`;
  }

  const [whole, fraction = ''] = run.split('.');
  if (whole.includes(',') && !THOUSANDS.test(whole) && !LAKHS.test(whole)) return null;

  let thousands = false;
  if (THOUSAND_AFTER.test(after)) {
    thousands = true;
    after = after.slice(1);
  }

  // Decimals are counted on what was typed, so nothing depends on how a fraction is held in memory.
  const decimals = fraction.replace(/0+$/, '').length - (thousands ? 3 : 0);
  if (decimals > 2) return null;
  const typed = Number(`${whole.replace(/,/g, '')}.${fraction || '0'}`) * (thousands ? 1000 : 1);
  const amount = Math.round(typed * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > NOTE_MAX_AMOUNT) return null;

  const before = text.slice(0, start)
    .replace(MARK_BEFORE_SIGN, '')
    .replace(MARK_BEFORE_LETTERS, '$1')
    .replace(PUNCTUATION_BEFORE, '');
  after = after
    .replace(SLASH_DASH_AFTER, ' ')
    .replace(MARK_AFTER, ' ')
    .replace(PUNCTUATION_TOUCHING_AFTER, ' ')
    .replace(PUNCTUATION_ALONE_AFTER, ' ');

  return { amount, words: `${before} ${after}`.replace(/\s+/g, ' ').trim() };
}

/**
 * Up to `limit` distinct words lines, most used first, the newer first on a tie; never ''.
 * "Chai" and "chai" are one, spelled the way it was last typed.
 */
export function wordsUsedBefore(notes: readonly QuickNote[], limit = 6): string[] {
  const seen = new Map<string, { words: string; uses: number; newest: string }>();
  for (const note of notes) {
    const words = note.words.trim();
    if (!words) continue;
    const key = words.toLowerCase();
    const entry = seen.get(key);
    if (!entry) {
      seen.set(key, { words, uses: 1, newest: note.createdAt });
    } else {
      entry.uses += 1;
      if (note.createdAt > entry.newest) {
        entry.newest = note.createdAt;
        entry.words = words;
      }
    }
  }
  return [...seen.values()]
    .sort((a, b) => b.uses - a.uses || (a.newest < b.newest ? 1 : a.newest > b.newest ? -1 : 0))
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.words);
}

/**
 * A note's amount as the app shows it: "₹250", "₹1,20,000", "₹12.50". Whole rupees show no paise;
 * anything else shows both digits. Never rounded to the rupee, as fmtCurrency does: a note is checked
 * against what was paid.
 */
export function noteAmountLabel(amount: number): string {
  const paise = Number.isInteger(amount) ? 0 : 2;
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: paise, maximumFractionDigits: 2 })}`;
}

/** "in 1 note, outside your proven total" / "in 3 notes, outside your proven total" */
export function notesTotalLine(count: number): string {
  return `in ${count.toLocaleString('en-IN')} ${count === 1 ? 'note' : 'notes'}, outside your proven total`;
}

/** The phone's own date as "2026-12-31": the day the person is living, not the day in UTC. */
export function todayForNote(now: Date = new Date()): string {
  return toLocalDateString(now);
}

/**
 * Whether the server still takes this day for a note written now. It takes a new date from 366 days back by
 * its own calendar (QuickNoteService), which can be a day off the phone's, so the phone counts 365.
 */
export function noteDayStillTaken(noteDate: string, today: string): boolean {
  const now = fromLocalDateString(today);
  return noteDate >= toLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 365));
}

/** How a note was paid, as the app says it. */
export function paidWithLabel(paidWith: PaidWith): string {
  return paidWith === 'CASH' ? 'Cash' : 'Bank or card';
}

/** A rupee mark if any, one number, and nothing else. */
const AMOUNT_ALONE = /^\s*(?:[₹₨]|(?:rs|inr)\.?)?\s*[\d,.]+k?\s*$/i;

/**
 * An amount typed in a box of its own, where a note is changed. It is read by the rules of the typed line,
 * so "1,200", "12.5" and "2k" mean here what they mean there. null for anything that is not one amount.
 */
export function readNoteAmount(typed: string): number | null {
  if (!AMOUNT_ALONE.test(typed)) return null;
  const read = parseNoteLine(typed);
  return read && read.words === '' ? read.amount : null;
}

/** Whether the words are no longer than a note keeps, counted the way the server counts. */
export function noteWordsFit(words: string): boolean {
  return Array.from(words.trim()).length <= NOTE_MAX_WORDS;
}

/** "Today", "Yesterday", "29 Dec", and with its year when that is not this year: "31 Dec 2025". */
export function noteDayLabel(noteDate: string, today: string): string {
  if (noteDate === today) return 'Today';
  const now = fromLocalDateString(today);
  const yesterday = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (noteDate === yesterday) return 'Yesterday';
  const day = fromLocalDateString(noteDate);
  const year = day.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return withSep(day.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year }));
}

export interface NotesDay { key: string; title: string; data: QuickNote[] }

/** The notes under the day each is about: the newest day first, and within a day the note written last first. */
export function notesByDay(notes: readonly QuickNote[], today: string): NotesDay[] {
  const ordered = [...notes].sort((a, b) => b.noteDate.localeCompare(a.noteDate) || b.createdAt.localeCompare(a.createdAt));
  const days: NotesDay[] = [];
  for (const note of ordered) {
    const last = days[days.length - 1];
    if (last?.key === note.noteDate) last.data.push(note);
    else days.push({ key: note.noteDate, title: noteDayLabel(note.noteDate, today), data: [note] });
  }
  return days;
}
