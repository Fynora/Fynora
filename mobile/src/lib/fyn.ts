import type { FynCard, FynCardRow, FynChatItem, FynQuestion, FynTyped } from '../api/endpoints';
import type { FynPlace } from '../navigation/types';
import { rupees } from './insightsPage';

/** What Ask Fyn writes and measures around the server's answers. No figure is worked out here: only how long
 *  a bar is beside the others. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NOT_AVAILABLE = "You can't type questions right now. You can still tap one.";

/** The question the server would offer for this month, in the words it would use. */
export function spendingIn(month: string, category?: string): FynQuestion {
  const [y, m] = month.split('-').map(Number);
  return {
    text: `${category ? `How much went to ${category}` : 'How much did I spend'} in ${MONTHS[m - 1]} ${y}?`,
    lookup: 'SPENDING', categories: category ? [category] : [], from: month, to: month,
  };
}
/** "November" of a "2026-11", for a button's name. */
export const monthOf = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1];
/** This month beside the one before it, in the words the server would use. */
function withMonthBefore(month: string): FynQuestion {
  const [y, m] = month.split('-').map(Number);
  const [by, bm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  return {
    text: `How much did I spend from ${MONTHS[bm - 1]}${by === y ? '' : ` ${by}`} to ${MONTHS[m - 1]} ${y}?`,
    lookup: 'SPENDING', categories: [], from: `${by}-${String(bm).padStart(2, '0')}`, to: month,
  };
}

/** The server's questions, with the one that fits the page Fyn was opened from first. */
export function questionsAt(place: FynPlace | undefined, ready: FynQuestion[]): FynQuestion[] {
  if (!place) return ready;
  const spending = ready.filter((q) => q.lookup === 'SPENDING');
  // No month on the page and no spending to ask about: nothing would fit better than what there is.
  const month = place.month ?? spending[0]?.to;
  const first = place.screen === 'transactions' ? spending.find((q) => q.categories.length > 0)
    : !month ? undefined : place.screen === 'home' ? spendingIn(month) : withMonthBefore(month);
  return first ? [first, ...ready.filter((q) => q.text !== first.text)] : ready;
}
export const BUDGETS_QUESTION: FynQuestion = { text: 'Am I over any budget?', lookup: 'BUDGETS', categories: [], from: null, to: null };

/**
 * Read and agreed to before the first typed question: what typing sends to the AI. When what is sent changes, change the
 * words and the version here, in the other app and in the server's FynNotice, together: everyone is then asked again.
 */
export const FYN_NOTICE = {
  version: '2026-12',
  title: 'Before you type a question',
  intro: 'When you type a question, Fynora sends this to Claude, made by Anthropic:',
  sent: [
    'Your question, and earlier ones you typed in this chat.',
    "Fynora's standard category names, and any category you created if you name it.",
    'The account details needed to answer.',
    'The text in a screenshot you attach, not the image, and in earlier ones in this chat, with their answers.',
  ],
  kept: "Fynora first hides people's names and account numbers it recognises. Everything else is sent as written. Questions you tap never go to AI.",
};

/** The line under the question box, or in its place when nothing can be typed. */
export function typedLine({ state, left, limit }: FynTyped): string {
  switch (state) {
    case 'READY':
      return left == null || limit == null ? 'Figures come from your statements. This is not financial advice.'
        : `${left} of ${limit} free questions left today. Questions you tap are free.`;
    case 'LIMIT_REACHED':
      return `You've used your ${limit == null ? '' : `${limit} `}free questions for now. Questions you tap are always free.`;
    case 'AI_OFF': return 'Turn on AI features to type your own questions.';
    case 'TRY_LATER': return "Fyn couldn't answer your last typed questions. Try again later. You can still tap a question.";
    default: return NOT_AVAILABLE;
  }
}

/** Past chats under "Today", "This week" and then their month. They come newest first and stay so. */
export function groupChats(chats: FynChatItem[], now: Date): { label: string; chats: FynChatItem[] }[] {
  const daysAgo = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  const groups: { label: string; chats: FynChatItem[] }[] = [];
  for (const chat of chats) {
    const at = new Date(chat.updatedAt);
    const month = MONTHS[at.getMonth()] + (at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`);
    const label = at >= daysAgo(0) ? 'Today' : at >= daysAgo(6) ? 'This week' : month;
    const last = groups[groups.length - 1];
    if (last?.label === label) last.chats.push(chat); else groups.push({ label, chats: [chat] });
  }
  return groups;
}

export const isKnownShape = (card: FynCard) => ['ROWS', 'BARS', 'MONTHS'].includes(card.shape);

/** "As of 24 December" on an answer from an earlier day: its figures are the ones it was given then. */
export function asOfLine(card: FynCard, today: string): string | null {
  if (!card.asOf || card.asOf === today) return null;
  const [y, m, d] = card.asOf.split('-').map(Number);
  return `As of ${d} ${MONTHS[m - 1]}${card.asOf.slice(0, 4) === today.slice(0, 4) ? '' : ` ${y}`}`;
}

/** `out` is money spent or a budget gone over, `in` is money that came back. */
export type Tone = 'out' | 'in' | 'ink';
export interface CardLine {
  label: string;
  words: string | null;
  /** Null when the amount is not known. */
  amount: string | null;
  tone: Tone;
  /** 0 to 100, or null for a row without a bar. */
  bar: number | null;
  partial: boolean;
  /** A budget past its limit, whose bar is red. */
  over: boolean;
}

function toneOf(card: FynCard, { amount, limit }: FynCardRow): Tone {
  if (amount == null) return 'ink';
  if (limit != null) return amount > limit ? 'out' : 'ink';
  if (card.kind !== 'SPENDING' || amount === 0) return 'ink';
  return amount > 0 ? 'out' : 'in';
}

export function lineOf(card: FynCard, row: FynCardRow, largest: number | null): CardLine {
  const { label, amount, limit, payments, detail, partial } = row;
  const tone = toneOf(card, row);
  const words = [
    limit == null ? null : `of ${rupees(limit)}`,
    payments ? `${payments} ${payments === 1 ? 'payment' : 'payments'}` : null,
    detail,
    partial && amount != null ? 'part of the month' : null,
  ].filter(Boolean).join(', ');
  const whole = limit ?? largest ?? 0;
  const bar = amount == null || amount <= 0 ? 0 : whole <= 0 ? 100 : Math.min(100, (amount / whole) * 100);
  return {
    label, words: words || null, tone, partial, over: limit != null && tone === 'out', bar: largest == null ? null : bar,
    amount: amount == null ? null : tone === 'in' ? `+${rupees(-amount)}` : rupees(amount),
  };
}

const largestOf = (rows: FynCardRow[]) => Math.max(0, ...rows.map((r) => r.amount ?? 0));

/** The rows of a card, or its months when they do not fit as columns. */
export function linesOf(card: FynCard, rows: FynCardRow[] = card.rows): CardLine[] {
  const largest = card.shape === 'BARS' || rows === card.months ? largestOf(rows) : null;
  return rows.map((row) => lineOf(card, row, largest));
}

export interface MonthColumn extends CardLine { short: string; asked: boolean }

/** What fits beside each other in the narrowest place a card is drawn, a 320-point phone, in characters. */
const WIDEST = 36;

/** The months as columns, or null when there are too many, or their amounts are too long, to sit side by side. */
export function columnsOf(card: FynCard): MonthColumn[] | null {
  if (card.shape !== 'MONTHS' || card.months.length === 0 || card.months.length > 6) return null;
  const largest = largestOf(card.months);
  const columns = card.months.map((row) => ({
    ...lineOf(card, row, largest), short: row.label.slice(0, 3), asked: row.label === card.period,
  }));
  const longest = Math.max(...columns.map((c) => c.amount?.length ?? 0));
  return longest * columns.length > WIDEST ? null : columns;
}
