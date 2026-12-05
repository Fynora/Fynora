import type { OpenItem, PersonDetail } from '../api/endpoints';
import { dayMonth } from './people';

/**
 * The summary the user shares with a person (people spec Part 10): written to them, plainly, from
 * what is still open since the balance was last zero. Sid 2026-12-03: a part-paid item reads as what
 * is left of it; it also serves when the user is the one who owes, then with no pay link. Fynora
 * sends nothing: the user shares it themselves. mobile/src/lib/personSummary.ts says the same.
 */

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

/** The message "Ask <person>" shares: what is open, then the pay link. It greets nobody by name: the
 *  label may be the bank's line ("UPI vpa:...") or a name with a role in it ("Flatmate Priya"), and
 *  the user sends it straight to that person anyway. A bare upi:// link reads as spam in a chat. */
export function askMessage(payUrl: string, owed: number): string {
  return `Hi, a reminder that ${summaryRupees(owed)} is still open between us. Pay here: ${payUrl}`;
}
