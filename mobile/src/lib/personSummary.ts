import type { OpenItem, PersonDetail } from '../api/endpoints';
import { fromLocalDateString, withSep } from './format';

/**
 * The summary the user shares with a person (people spec Part 10): written to them, plainly, from
 * what is still open since the balance was last zero. Sid 2026-12-03: a part-paid item reads as what
 * is left of it; it also serves when the user is the one who owes, then with no pay link. Fynora
 * sends nothing: the user shares it themselves. frontend/src/lib/personSummary.ts says the same.
 */

/** "4 Oct": a day and a short month, Sep never Sept. */
export function dayMonth(date: string): string {
  return withSep(fromLocalDateString(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
}

/** "₹1,000", or "₹700.50" when there are paise: a sum someone may pay exactly. */
export function summaryRupees(n: number): string {
  const paise = Math.round(Math.abs(n) * 100);
  const whole = paise % 100 === 0;
  return '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
}

/** Who the summary greets: the name the user gave as it is; else the first word of the bank's name
 *  (in its own case, or capitalised when the bank wrote it all in capitals); else nobody. */
export function greetingName(label: string, bankLabel: string | null | undefined): string | null {
  if (bankLabel) return label.trim() || null;
  const first = label.trim().split(/\s+/)[0] ?? '';
  if (!/^[A-Za-z]{2,}$/.test(first) || first.toLowerCase() === 'unknown') return null;
  return first === first.toUpperCase() ? first[0] + first.slice(1).toLowerCase() : first;
}

function line(item: OpenItem): string {
  // An overpayment's original is the whole payment, of which only this much was extra.
  const extra = item.kind === 'PAID_BACK' ? 'extra you sent' : item.kind === 'REPAID' ? 'extra I sent' : null;
  const amount = !extra && item.left < item.original
    ? `${summaryRupees(item.left)} left of ${summaryRupees(item.original)}`
    : summaryRupees(item.left);
  const what = item.note || extra || (item.kind === 'BORROWED' ? 'borrowed' : null);
  return `${amount}${what ? ` ${what}` : ''} on ${dayMonth(item.date)}`;
}

/** The text to share, or null when there is nothing open to say (settled, or an older server). The
 *  pay link goes in only when the person owes the user. */
export function summaryText(
  p: Pick<PersonDetail, 'label' | 'bankLabel' | 'owedToUser' | 'openItems'>,
  payUrl: string | null,
): string | null {
  const items = p.openItems ?? [];
  if (p.owedToUser === 0 || items.length === 0) return null;
  const name = greetingName(p.label, p.bankLabel);
  const hi = name ? `Hi ${name}, ` : 'Hi, ';
  const lines = items.map(line).join(', ');
  const total = items.length > 1 ? ` ${summaryRupees(p.owedToUser)} in all.` : '';
  if (p.owedToUser < 0) return `${hi}here's what I owe you: ${lines}.${total}`;
  return `${hi}here's what's open between us: ${lines}.${total}${payUrl ? `\nPay here: ${payUrl}` : ''}`;
}

/** A trip as its settle panel sees it: its name, and the bills on it (People Part 16, PR 4). */
export interface TripScope {
  name: string;
  /** The user's own payments tagged to the trip. */
  billIds: ReadonlySet<string>;
  /** The bills friends paid on the trip. */
  otherBillIds: ReadonlySet<string>;
}

/** The open items that come from this trip's bills: an older server names no bill, and gives none. */
export function tripItems(p: Pick<PersonDetail, 'openItems'>, trip: TripScope): OpenItem[] {
  return (p.openItems ?? []).filter((i) => (i.txnId != null && trip.billIds.has(i.txnId))
    || (i.otherBillId != null && trip.otherBillIds.has(i.otherBillId)));
}

/**
 * The summary shared from a trip page: only the trip's own lines, then what that comes to and, when the
 * person's whole balance differs, the whole too -- the pay link and "Paid in cash" act on the whole
 * balance (Sid 2026-12-14). With nothing of the trip still open, the person page's own summary.
 */
export function tripSummaryText(
  p: Pick<PersonDetail, 'label' | 'bankLabel' | 'owedToUser' | 'openItems'>,
  trip: TripScope,
  payUrl: string | null,
): string | null {
  if (p.owedToUser === 0) return null;
  const items = tripItems(p, trip);
  if (items.length === 0) return summaryText(p, payUrl);
  const name = greetingName(p.label, p.bankLabel);
  const hi = name ? `Hi ${name}, ` : 'Hi, ';
  const lines = items.map(line).join(', ');
  const tripPaise = items.reduce((sum, i) => sum + Math.round(i.left * 100), 0);
  const allPaise = Math.round(Math.abs(p.owedToUser) * 100);
  const total = tripPaise === allPaise
    ? (items.length > 1 ? ` ${summaryRupees(p.owedToUser)} in all.` : '')
    : ` ${summaryRupees(tripPaise / 100)} for the trip, ${summaryRupees(p.owedToUser)} in all.`;
  if (p.owedToUser < 0) return `${hi}here's what I owe you from ${trip.name}: ${lines}.${total}`;
  return `${hi}here's what's open between us from ${trip.name}: ${lines}.${total}${payUrl ? `\nPay here: ${payUrl}` : ''}`;
}
