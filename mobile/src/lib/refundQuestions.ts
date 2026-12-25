import type { RefundSuggestion, UnresolvedRow, UnresolvedSender } from '../types';
import { fmtDate } from './format';
import { dayMonth } from './personSummary';

export type RefundRow = UnresolvedRow & { refundSuggestion: RefundSuggestion };
export type RefundItem = { kind: 'refund'; key: string; row: RefundRow; sender: UnresolvedSender };
/** One thing to ask in "Money not counted yet": about one payment, or about a sender. */
export type ReviewItem = RefundItem | { kind: 'sender'; key: string; sender: UnresolvedSender };

function hasSuggestion(row: UnresolvedRow): row is RefundRow {
  return !!row.refundSuggestion;
}

function amountOf(item: ReviewItem): number {
  return item.kind === 'refund' ? item.row.amount : item.sender.total;
}

function largestFirst(items: ReviewItem[]): ReviewItem[] {
  return [...items].sort((a, b) => amountOf(b) - amountOf(a));
}

/** The sender with only these payments, so its count, total and latest date are of what is listed. */
export function senderOf(sender: UnresolvedSender, rows: UnresolvedRow[]): UnresolvedSender {
  const latest = rows.reduce((a, b) => (b.date > a.date ? b : a));
  return {
    ...sender, rows, count: rows.length, sampleTransactionId: latest.id, latestDate: latest.date,
    accountName: latest.accountName,
    // In paise, so 0.1 and 0.2 do not add up to 0.30000000000000004.
    total: rows.reduce((n, r) => n + Math.round(r.amount * 100), 0) / 100,
  };
}

/** Each payment that may be a refund asks its own question; a sender's other payments stay together. */
export function reviewItems(senders: UnresolvedSender[]): ReviewItem[] {
  return largestFirst(senders.flatMap((sender): ReviewItem[] => {
    const asked = sender.rows.filter(hasSuggestion);
    if (asked.length === 0) return [{ kind: 'sender', key: `sender-${sender.sampleTransactionId}`, sender }];
    const items: ReviewItem[] = asked.map((row) => ({ kind: 'refund', key: `refund-${row.id}`, row, sender }));
    const rest = sender.rows.filter((r) => !hasSuggestion(r));
    if (rest.length > 0) {
      const left = senderOf(sender, rest);
      items.push({ kind: 'sender', key: `sender-${left.sampleTransactionId}`, sender: left });
    }
    return items;
  }));
}

/**
 * What to show: up to `limit` things still to answer, and every answered question, which stays where
 * it was so its Undo does not vanish when the list reloads without it.
 */
export function shownItems(items: ReviewItem[], answered: RefundItem[], limit = Infinity): { shown: ReviewItem[]; more: boolean } {
  const done = new Set(answered.map((a) => a.key));
  const waiting = items.filter((i) => !done.has(i.key));
  return { shown: largestFirst([...answered, ...waiting.slice(0, limit)]), more: waiting.length > limit };
}

/** "11 Oct", with the year when it is not the year of the payment it is shown beside. */
export function dayBeside(date: string, beside: string): string {
  return date.slice(0, 4) === beside.slice(0, 4) ? dayMonth(date) : fmtDate(date) ?? date;
}
