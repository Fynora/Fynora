import { formatDate } from './calendar';
import { counterpartyLabel } from './counterpartyLabel';
import { toLocalDateString } from './format';
import { dayHeading as dayName, rowWords } from './ledgerRow';
import { rupees } from './rupees';
import type { Transaction } from '../types';

/**
 * The Transactions list's row logic, kept apart from the screen so it can be tested as plain
 * functions: how transactions are grouped into days, what a row is titled, what a screen reader
 * says for it, and how the fetched pages become the list's items.
 */

// A word is a run of the letters A to Z; an apostrophe between letters stays inside it, so
// "DOMINO'S" is one word. Letters outside A to Z are left alone: statements print these names in
// plain capitals, and a pattern that names other alphabets is one more thing to get wrong.
const WORD = /[A-Za-z]+(?:'[A-Za-z]+)*/g;

// Payment rails and banking terms that stay in capitals (the owner, 2026-10-16): "Upi" and "Neft"
// read as typos. A fixed list, not a guess at what is an abbreviation; a whole word only, so
// "POSTAL" is still softened.
const KEPT_IN_CAPITALS: ReadonlySet<string> = new Set([
  'UPI', 'NEFT', 'IMPS', 'RTGS', 'ATM', 'POS', 'EMI', 'ECS', 'NACH', 'GST', 'TDS', 'SIP',
]);

/**
 * The owner's choice for row titles (design, 2026-10-12): a word printed entirely in capitals is
 * shown with only its first letter capital. A word that already has a small letter, a single
 * letter, digits and punctuation are left exactly as printed. An abbreviation therefore reads as a
 * word ("IRCTC" as "Irctc"); that cost was accepted with the choice, except for the banking terms
 * in KEPT_IN_CAPITALS above.
 */
export function softenCapitals(text: string): string {
  return text.replace(WORD, (word) => {
    const letters = word.replace(/'/g, '');
    if (letters.length < 2 || word !== word.toUpperCase() || KEPT_IN_CAPITALS.has(word)) return word;
    return word[0] + word.slice(1).toLowerCase();
  });
}

/** Lower case, with every run of anything that is not a letter or digit as one space: the same
 *  reduction the server's merchant label has already been through. */
function plain(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function capitaliseIfLower(text: string): string {
  if (text !== text.toLowerCase()) return text;
  return text.replace(/(^|\s)([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase())
    // The casing here is made up, so a banking term gets its capitals back (KEPT_IN_CAPITALS).
    .replace(WORD, (word) => (KEPT_IN_CAPITALS.has(word.toUpperCase()) ? word.toUpperCase() : word));
}

function printedTitle(description: string, merchant: string): string {
  const words = plain(merchant).split(' ').filter(Boolean);
  if (words.length === 0) return description || 'Transaction';
  const key = words.join(' ');

  // A description without a slash that begins with the merchant is plain words already (a
  // hand-entered transaction, an unstructured bank line): it is the title, in full. The slash
  // test keeps out the layouts that print the payee ahead of a structured narration.
  if (description && !description.includes('/')) {
    const reduced = plain(description);
    if (reduced === key || reduced.startsWith(`${key} `)) return description;
  }

  // Otherwise the merchant's words are looked for inside the description, whatever punctuation
  // sits between them, as whole words. `words` holds only a-z and 0-9, so nothing in it can act
  // as a pattern character.
  const found = new RegExp(`(?:^|[^A-Za-z0-9])(${words.join('[^A-Za-z0-9]+')})(?![A-Za-z0-9])`, 'i').exec(description);
  if (found) return found[1];

  return capitaliseIfLower(merchant);
}

/**
 * Who a transaction was with, as the row shows it. The server's `merchant` cannot be shown as it
 * is: it is lower case, stripped of punctuation and cut to four words, for hand-entered
 * transactions too. See the design document for the order of the rules and what was measured
 * (docs/superpowers/specs/2026-10-11-mobile-transactions-redesign-design.md, "Row title").
 */
export function rowTitle(t: Pick<Transaction, 'description' | 'merchant'> & { personName?: string | null }): string {
  // People spec Part 8: the name the user gave the person on the other side, exactly as they typed it.
  const given = (t.personName ?? '').trim();
  if (given) return given;
  const description = (t.description ?? '').trim();
  const merchant = (t.merchant ?? '').trim();
  return softenCapitals(merchant ? printedTitle(description, merchant) : description || 'Transaction');
}

/** What a screen reader says for a row, as one sentence: what is on the row, then what a mark on it means,
 *  who was on the other side, and the date, whose heading is a separate element. */
export function rowSpokenLabel(t: Transaction, { account, share }: { account?: string; share?: number } = {}): string {
  return [
    rowTitle(t),
    `${rupees(t.amount)} ${t.type === 'INCOME' ? 'received' : 'paid'}`,
    share !== undefined && `Your share ${rupees(share)}`,
    ...rowWords(t).map((w) => w.hint ?? w.word),
    t.categoryName || 'No category',
    account,
    counterpartyLabel(t.counterpartyType, t.type, t.relationship)?.full,
    formatDate(t.date),
  ].filter(Boolean).join(', ');
}

/** "Today", "Yesterday", or the day as the web says it. */
export function dayHeading(date: string, today: Date): string {
  if (date === toLocalDateString(today)) return 'Today';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  return date === toLocalDateString(yesterday) ? 'Yesterday' : dayName(date);
}

/**
 * Every fetched page as one list with each transaction once. The server's search has returned the
 * same row on two pages (its sort had no tie-break, and rows can move between two requests); the
 * first copy keeps its place and later copies are dropped, so a row is neither listed nor counted
 * twice.
 */
export function mergePagesById(pages: readonly { content: Transaction[] }[]): Transaction[] {
  const seen = new Set<string>();
  const merged: Transaction[] = [];
  for (const page of pages) {
    for (const t of page.content) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      merged.push(t);
    }
  }
  return merged;
}

/** Drawing one very long card in a single pass is what measured as expensive, so a day is cut. */
export const DAY_PIECE_SIZE = 25;

export interface DayPiece {
  key: string;
  date: string;
  /** The day's heading, on its first piece only. */
  heading: string | null;
  rows: Transaction[];
  first: boolean;
  last: boolean;
}

/** The list's items: each day as one card, cut into pieces. `today` comes from the caller, so a screen left open
 *  over midnight can have its headings made again. */
export function buildDayPieces(rows: Transaction[], today: Date = new Date()): DayPiece[] {
  // By date, not by neighbour: a day stays one card even if a row of it arrives out of place.
  const days = new Map<string, Transaction[]>();
  for (const t of rows) {
    const day = days.get(t.date);
    if (day) day.push(t); else days.set(t.date, [t]);
  }
  const pieces: DayPiece[] = [];
  for (const [date, inDay] of days) {
    for (let at = 0; at < inDay.length; at += DAY_PIECE_SIZE) {
      pieces.push({
        key: `${date}#${at / DAY_PIECE_SIZE}`, date, heading: at === 0 ? dayHeading(date, today) : null,
        rows: inDay.slice(at, at + DAY_PIECE_SIZE), first: at === 0, last: at + DAY_PIECE_SIZE >= inDay.length,
      });
    }
  }
  return pieces;
}

/**
 * Phase 5 (Low-Priority Polish). Mobile equivalent of the web's identical statusBadges
 * (frontend/src/pages/Ledger.tsx) -- see that function's own doc comment: `needsCategoryReview`
 * and `recurring` are independent booleans, both worth showing at once (a recurring subscription
 * that also needs a category review is real, and a reader shouldn't lose the "this repeats"
 * signal just because the row also needs review). Reviewed/Categorized only fills in when
 * NEITHER of those is true -- the "nothing else to say" fallback, not one more option in a chain.
 * Every field this reads (needsCategoryReview, recurring, categoryManuallySet) already exists on
 * Transaction; this was never fetched-but-unrendered so much as never rendered at all on mobile.
 *
 * <p>Plan 6, Track B mobile parity added `pendingBankCorrection` here too -- unlike web (where
 * this badge is its own clickable button, since web's badges ARE buttons), mobile's badges are
 * all plain, non-interactive Text pills; the interactive path here is a dedicated icon button on
 * the row (mirrors source/edit/explain), not the badge itself. Folding it into this same function
 * keeps it visually consistent with every other review-state label a row can carry.
 */
export function statusBadges(t: Transaction): { label: string; tone: 'warning' | 'primary' | 'success' | 'danger' }[] {
  const badges: { label: string; tone: 'warning' | 'primary' | 'success' | 'danger' }[] = [];
  if (t.pendingBankCorrection) badges.push({ label: 'Bank correction', tone: 'danger' });
  if (t.needsCategoryReview) badges.push({ label: 'Needs review', tone: 'warning' });
  if (t.recurring) badges.push({ label: 'Recurring', tone: 'primary' });
  if (badges.length === 0) {
    badges.push(t.categoryManuallySet ? { label: 'Reviewed', tone: 'primary' } : { label: 'Categorized', tone: 'success' });
  }
  return badges;
}
