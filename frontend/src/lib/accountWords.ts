import type { Account } from '../types';
import { formatDate } from '../utils/date';
import { isBalanceUnknown } from './amountOwed';
import { dayMonth, daysBetween } from './people';
import { longMonth } from './statementMonths';
import { money } from './statementRows';

/**
 * What the Accounts page says about a balance: where it comes from, how old it is, and what deleting
 * the account does. No screen code, so the phone app can take the same words. Dates are YYYY-MM-DD.
 * Design: docs/superpowers/specs/2026-12-29-accounts-web-redesign-design.md, sections 4 and 6.5.
 */

/** A monthly statement usually arrives within this many days. */
const OLD_AFTER_DAYS = 45;

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
const isCard = (a: Account) => a.accountType === 'CREDIT_CARD';
const notKnown = (a: Account) => (isCard(a) ? 'Amount owed not known' : 'Balance not known');
const yearOf = (date: string) => date.slice(0, 4);

/** The day the balance was right, or null for one that is not known and for an investment. */
const dateOf = (a: Account) => (a.accountType === 'INVESTMENT' || isBalanceUnknown(a) ? null : a.balanceAsOf ?? null);

export function isOld(a: Account, today: string): boolean {
  const date = dateOf(a);
  return date !== null && daysBetween(date, today) > OLD_AFTER_DAYS;
}

function recordedText(a: Account, today: string): string {
  const date = dateOf(a);
  const day = date && (yearOf(date) === yearOf(today) ? dayMonth(date) : formatDate(date));
  if (a.balanceSource === 'ADDED_UP') return day ? `Worked out, ${day}` : 'Worked out';
  if (!day) return '';
  const after = a.paymentsAfterBalance ? ` + ${a.paymentsAfterBalance} after` : '';
  if (a.balanceSource === 'TYPED') return `You entered, ${day}${after}`;
  if (a.balanceSource === 'STATEMENT') return after ? `${day}${after}` : `On ${day}`;
  return '';
}

/** The digits an account number is shown by, or nothing when it is not known. */
export const lastFour = (a: Account) => (a.accountNumberMasked ?? '').replace(/\D/g, '').slice(-4);

/** The figure itself. A card that was overpaid is in credit: a minus there would read as money owed. */
export const amountText = (a: Account) => (isCard(a) && a.balance < 0 ? `${money(-a.balance)} in credit` : money(a.balance));

/** How much of a card's limit is used, in percent. Null when there is nothing to compare. */
export function limitUsed(a: Account): number | null {
  if (!isCard(a) || isBalanceUnknown(a) || !a.creditLimit || a.creditLimit <= 0 || a.balance < 0) return null;
  return (a.balance / a.creditLimit) * 100;
}

/** What to do about a balance that is not known. Another statement is no help when the ones here don't show it. */
export function unknownHelp(a: Account): string {
  if (a.statementsCount === 0) return "Import a statement, or enter it yourself. Until then it's left out of your net worth.";
  const statements = a.statementsCount === 1 ? "Your statement doesn't" : "Your statements don't";
  return `${statements} show ${isCard(a) ? 'what you owe' : 'the balance'}. Until you enter it, it's left out of your net worth.`;
}

/** Under the account's name. `asked`: the page is asking which bank it is from. */
export function bankLine(a: Account, asked: boolean): string {
  const last4 = lastFour(a);
  const unnamed = a.accountType === 'WALLET' ? 'Wallet' : asked ? 'Bank not known' : 'Other bank';
  return `${a.bank?.officialName || unnamed}${last4 && ` ••${last4}`}`;
}

/** The short line under a balance in the list. `old` turns a date amber, so it is never set for a due date. */
export function rowLine(a: Account, today: string): { text: string; old: boolean } {
  if (isBalanceUnknown(a)) return { text: notKnown(a), old: false };
  if (isCard(a) && a.dueDate && a.dueDate >= today) {
    // 4 January is plain in December; a due date a year or more away needs its year.
    const far = daysBetween(today, a.dueDate) >= 365;
    return { text: `Pay by ${far ? formatDate(a.dueDate) : dayMonth(a.dueDate)}`, old: false };
  }
  return { text: recordedText(a, today), old: isOld(a, today) };
}

/** Where the balance comes from, in full. Empty when an older server doesn't say. */
export function sourceLine(a: Account): string {
  if (isBalanceUnknown(a)) return notKnown(a);
  if (a.balanceSource === 'ADDED_UP') return 'Worked out from your statements';
  const day = formatDate(a.balanceAsOf);
  if (!day) return '';
  const after = a.paymentsAfterBalance ? `, plus ${count(a.paymentsAfterBalance, 'transaction')} after it` : '';
  if (a.balanceSource === 'TYPED') return `You entered this on ${day}${after}`;
  if (a.balanceSource === 'STATEMENT') return after ? `Your statement of ${day}${after}` : `From your statement of ${day}`;
  return '';
}

/** Beside a net worth that leaves something out; null when it leaves nothing out. */
export function incompleteLabel(accounts: number, cards: number): string | null {
  const left = [accounts > 0 && count(accounts, 'account'), cards > 0 && count(cards, 'card')].filter(Boolean);
  return left.length > 0 ? `Incomplete: ${left.join(' and ')} not known` : null;
}

/**
 * The line under net worth. `oldest` is set when that account's balance is old: the page shows its name as a
 * link between the two sentences ("Sample Savings" "is the oldest.").
 */
export interface DatesLine { recorded: string; oldest: Account | null; ending: string }

export function datesLine(accounts: Account[], today: string): DatesLine | null {
  const dated = accounts.flatMap((account) => {
    const date = dateOf(account);
    return date ? [{ account, date }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (dated.length === 0) return null;
  const first = dated[0];
  const last = dated[dated.length - 1].date;
  const long = (date: string, withYear: boolean) => `${Number(date.slice(8))} ${longMonth(date.slice(0, 7), withYear)}`;
  const recorded = first.date === last
    ? `on ${long(last, true)}`
    : `between ${long(first.date, yearOf(first.date) !== yearOf(last))} and ${long(last, true)}`;
  const oldest = isOld(first.account, today) ? first.account : null;
  return { recorded: `Adds balances recorded ${recorded}.`, oldest, ending: oldest ? 'is the oldest.' : "It isn't a live figure." };
}

/**
 * What deleting the account does, only the lines that are true for it. The window itself says "Nothing
 * changes at your bank." above them and "This can't be undone." below. `hasOthers`: there are
 * other accounts. Whether anything here is matched with them is not sent, so that line says "any".
 */
export function deleteLines(a: Account, hasOthers: boolean): string[] {
  const { transactionsCount: rows, statementsCount: statements } = a;
  const typed = a.handTypedPayments ?? 0;
  const count = (n: number) => n.toLocaleString('en-IN');
  const lines: string[] = [];
  if (rows > 0) lines.push(`Its ${rows === 1 ? 'transaction leaves' : `${count(rows)} transactions leave`} your totals, budgets and reports, for past months too.`);
  if (a.balance !== 0 && !isBalanceUnknown(a)) {
    // What is owed on a card, and an overdrawn account, were lowering net worth.
    const lowered = isCard(a) === a.balance > 0;
    lines.push(`Its ${money(Math.abs(a.balance))} is no longer ${lowered ? 'taken off' : 'counted in'} your net worth here.`);
  }
  if (statements > 0) lines.push(`Its ${statements === 1 ? 'statement stays' : `${count(statements)} statements stay`} in Statement History for 7 days, to download.`);
  if (typed > 0) {
    lines.push(typed === 1
      ? "The transaction you typed in is in no statement, so it can't be brought back."
      : `The ${count(typed)} transactions you typed in are in no statement, so they can't be brought back.`);
  }
  if (hasOthers && rows > 0) lines.push('Any refunds or card payments matched with your other accounts lose that match.');
  return lines;
}
