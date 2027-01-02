import type { TransactionFilters } from '../api/endpoints';
import type { Transaction } from '../types';

const DAY = 24 * 60 * 60 * 1000;
const DAYS_EACH_WAY = 5;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const moved = (date: string, days: number) => new Date((dayOf(date) + days) * DAY).toISOString().slice(0, 10);

/** What to ask the server for: the same amount the other way, within five days. */
export function matchFilters(t: Transaction): TransactionFilters {
  const amount = Math.abs(t.amount);
  return {
    type: t.type === 'INCOME' ? 'EXPENSE' : 'INCOME', amountMin: amount, amountMax: amount,
    dateFrom: moved(t.date, -DAYS_EACH_WAY), dateTo: moved(t.date, DAYS_EACH_WAY), size: 100,
  };
}

/** Whether this can be the other side of `t`: money the other way, on another account, not joined to anything yet. */
export const canJoin = (t: Transaction, other: Transaction) => (
  other.id !== t.id && other.accountId !== t.accountId && other.type !== t.type
  && (other.reconciliationStatus !== 'TRANSFER' || other.awaitingTransferPartner === true));

/** Those of `rows` that can be, the nearest day first. */
export function likelyMatches(t: Transaction, rows: Transaction[]): Transaction[] {
  const away = (other: Transaction) => Math.abs(dayOf(other.date) - dayOf(t.date));
  return rows.filter((other) => canJoin(t, other)).sort((a, b) => away(a) - away(b));
}
