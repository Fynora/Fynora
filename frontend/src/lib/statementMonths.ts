import type { Account } from '../types';

/**
 * Which calendar months one account's statements cover, from the server's coverage report alone:
 * nothing is worked out from transactions. Dates stay YYYY-MM-DD text and are compared as text, so no
 * time zone can move a day. No screen code, so the phone app can take the same rule.
 */
export type MonthState = 'added' | 'partly' | 'missing' | 'next';
/** month: YYYY-MM */
export interface MonthChip { month: string; state: MonthState }
/** `missing` holds every month with no day covered, oldest first, also those too old to be shown. */
export interface AccountMonths { chips: MonthChip[]; missing: string[]; next: string | null; addedUpTo: string | null }
export interface CoveredPeriod { periodStart: string; periodEnd: string; approximate?: boolean }

const SHOWN = 6;
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const monthOf = (date: string) => date.slice(0, 7);
const yearOf = (date: string) => date.slice(0, 4);
const two = (n: number) => String(n).padStart(2, '0');

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${two(m + 1)}`;
}
function daysIn(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
/** The same day one month later, or that month's last day when it is shorter (31 October to 30 November). */
function oneMonthAfter(date: string): string {
  const month = nextMonth(monthOf(date));
  return `${month}-${two(Math.min(Number(date.slice(8)), daysIn(month)))}`;
}

function stateOf(month: string, periods: CoveredPeriod[]): MonthState {
  // A file that prints no dates runs from its first payment to its last. A quiet last week is not a gap.
  if (periods.some((p) => p.approximate && monthOf(p.periodEnd) === month)) return 'added';
  const days = daysIn(month);
  let covered = 0;
  for (let d = 1; d <= days; d++) {
    const day = `${month}-${two(d)}`;
    if (periods.some((p) => p.periodStart <= day && day <= p.periodEnd)) covered++;
  }
  if (covered === days) return 'added';
  return covered > 0 ? 'partly' : 'missing';
}

export function accountMonths(segments: CoveredPeriod[], today: string): AccountMonths {
  if (segments.length === 0) return { chips: [], missing: [], next: null, addedUpTo: null };
  const firstDay = segments.map((s) => s.periodStart).sort()[0];
  const lastDay = segments.map((s) => s.periodEnd).sort().reverse()[0];

  const past: MonthChip[] = [];
  for (let month = monthOf(firstDay); month <= monthOf(lastDay); month = nextMonth(month)) {
    past.push({ month, state: stateOf(month, segments) });
  }
  // The last payment is not the end of the period, so a file with no dates counts as going to the month's end.
  const lastMonth = monthOf(lastDay);
  const printed = segments.some((s) => s.periodEnd === lastDay && !s.approximate);
  const next = oneMonthAfter(printed ? lastDay : `${lastMonth}-${two(daysIn(lastMonth))}`) <= today ? nextMonth(lastMonth) : null;
  return {
    chips: [...past, ...(next ? [{ month: next, state: 'next' as const }] : [])].slice(-SHOWN),
    missing: past.filter((c) => c.state === 'missing').map((c) => c.month),
    next,
    addedUpTo: lastDay,
  };
}

/** "September", or "September 2026" */
export function longMonth(month: string, withYear = false): string {
  const [y, m] = month.split('-').map(Number);
  return withYear ? `${NAMES[m - 1]} ${y}` : NAMES[m - 1];
}
/** "Sep" */
export const shortMonth = (month: string): string => longMonth(month).slice(0, 3);

/** One line under the months: what is missing, else what is next, then how far the statements go. */
export function monthsLine(m: AccountMonths, today: string): string {
  if (!m.addedUpTo) return '';
  const named = (month: string) => longMonth(month, yearOf(month) !== yearOf(today));
  const upTo = `Added up to ${Number(m.addedUpTo.slice(8))} ${named(monthOf(m.addedUpTo))}.`;
  if (m.missing.length === 1) return `${named(m.missing[0])}'s statement is missing. ${upTo}`;
  if (m.missing.length > 1) return `${m.missing.length} statements are missing. ${upTo}`;
  if (m.next) return `Next: ${named(m.next)}'s statement. ${upTo}`;
  return upTo;
}

/** An account linked through a bank connection, or kept by hand, has no statement months. */
export function qualifiesForMonths(a: Pick<Account, 'primarySource' | 'statementsCount'>): boolean {
  return a.primarySource === 'MANUAL' && a.statementsCount > 0;
}
