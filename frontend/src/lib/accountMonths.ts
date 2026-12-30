import type { AccountCoverage } from '../api/endpoints';
import type { StatementSummary } from '../types';
import { monthsBetween } from './ledgerAddress';
import { datesOf, isLive } from './statementTimeline';

/**
 * One account's month bars, from the balances its statements printed. No screen code, so the phone app
 * can take the same rule. Design: docs/superpowers/specs/2026-12-29-accounts-web-redesign-design.md, 4.3.
 */
export interface MonthBar {
  /** YYYY-MM */
  month: string;
  /** The closing balance, or a card's total due. Null when no statement ends in the month or it printed none. */
  value: number | null;
  /** Whether a statement ends in the month. */
  statement: boolean;
  /** No statement ends in the month, but a longer one covers all of it, so nothing is missing. */
  inside?: boolean;
}

/** Fewer known months than this say nothing about how a balance moves. */
export const LEAST_MONTHS = 3;

const SHOWN = 12;

/**
 * Oldest first, ending with the newest statement's month. A statement that printed no dates is placed by its
 * last transaction, which only `coverage` knows; without it that statement is left out. One that ends after
 * this month was misread, and would stretch the bars.
 */
export function monthBars(statements: StatementSummary[], accountType: string, today: string, coverage?: AccountCoverage): MonthBar[] {
  const spans: { start: string; end: string }[] = [];
  const latest = new Map<string, { statement: StatementSummary; end: string }>();
  for (const statement of statements.filter(isLive)) {
    const dates = datesOf(statement, coverage);
    if (!dates || dates.end.slice(0, 7) > today.slice(0, 7)) continue;
    const { end } = dates;
    spans.push(dates);
    const month = end.slice(0, 7);
    const other = latest.get(month);
    const later = !other || end > other.end || (end === other.end && statement.importedAt > other.statement.importedAt);
    if (later) latest.set(month, { statement, end });
  }
  const months = [...latest.keys()].sort();
  if (months.length === 0) return [];
  return monthsBetween(months[0], months[months.length - 1]).slice(0, SHOWN).reverse().map((month) => {
    const found = latest.get(month)?.statement;
    const value = accountType === 'CREDIT_CARD' ? found?.totalAmountDue : found?.closingBalance;
    const inside = !found && spans.some((s) => s.start <= `${month}-01` && s.end.slice(0, 7) > month);
    return { month, value: value ?? null, statement: found !== undefined, ...(inside ? { inside } : {}) };
  });
}
