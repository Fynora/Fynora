import type { SummaryFilters } from '../api/endpoints';
import { formatDate, lastDayOf } from './calendar';

/** What the Transactions page shows: the dates, the search and the filters, and what to ask the server for
 *  them. Identical file in frontend/src/lib and mobile/src/lib. */

export type Period =
  | { kind: 'all' }
  | { kind: 'month'; month: string }
  | { kind: 'day'; day: string }
  | { kind: 'range'; from?: string; to?: string };

export interface LedgerView {
  period: Period;
  q?: string;
  categoryId?: string;
  /** From a link that only knows the category's name; the hook turns it into an id. */
  categoryName?: string;
  accountId?: string;
  type?: 'EXPENSE' | 'INCOME';
  status?: string;
  international?: boolean;
  needsReview?: true;
  amountMin?: number;
  amountMax?: number;
  payeeOf?: string;
  personOf?: string;
  sortOpen: boolean;
}

/** The most days a chosen range can have and still be drawn one bar a day. */
const MOST_DAY_BARS = 31;

function daysIn(from: string, to: string): number {
  const at = (date: string) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((at(to) - at(from)) / 86_400_000) + 1;
}

export function periodOf(from: string | undefined, to: string | undefined): Period {
  if (!from && !to) return { kind: 'all' };
  if (from && from === to) return { kind: 'day', day: from };
  const month = from?.slice(0, 7);
  if (month && from === `${month}-01` && to === lastDayOf(month)) return { kind: 'month', month };
  return { kind: 'range', ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

export function datesOf(period: Period): { dateFrom?: string; dateTo?: string } {
  switch (period.kind) {
    case 'all': return {};
    case 'month': return { dateFrom: `${period.month}-01`, dateTo: lastDayOf(period.month) };
    case 'day': return { dateFrom: period.day, dateTo: period.day };
    case 'range': return { ...(period.from ? { dateFrom: period.from } : {}), ...(period.to ? { dateTo: period.to } : {}) };
  }
}

/** The dates the bars cover. A day keeps its whole month on screen, with the day marked in it. */
export function barsDates(period: Period): { dateFrom?: string; dateTo?: string; by: 'month' | 'day' } {
  if (period.kind === 'day') return barsDates({ kind: 'month', month: period.day.slice(0, 7) });
  const dates = datesOf(period);
  const short = !!dates.dateFrom && !!dates.dateTo && daysIn(dates.dateFrom, dates.dateTo) <= MOST_DAY_BARS;
  return { ...dates, by: short ? 'day' : 'month' };
}

export const monthName = (month: string) => formatDate(`${month}-01`, { month: 'long', year: 'numeric' });

export function periodName(period: Period): string {
  switch (period.kind) {
    case 'all': return 'All dates';
    case 'month': return monthName(period.month);
    case 'day': return formatDate(period.day);
    case 'range':
      if (period.from && period.to) return `${formatDate(period.from)} to ${formatDate(period.to)}`;
      return period.from ? `From ${formatDate(period.from)}` : `Up to ${formatDate(period.to)}`;
  }
}

/** Where the card's back button leads: a day to its month, a month or a range to all dates. */
export function up(period: Period): { to: Period; label: string } | null {
  if (period.kind === 'all') return null;
  if (period.kind !== 'day') return { to: { kind: 'all' }, label: 'All dates' };
  const month = period.day.slice(0, 7);
  return { to: { kind: 'month', month }, label: monthName(month) };
}

/** What the list and the totals are asked for. A category still given by name is not in it. */
export function filtersOf(view: LedgerView): SummaryFilters {
  const { period, q, categoryId, accountId, type, status, international, needsReview, amountMin, amountMax, payeeOf, personOf } = view;
  const filters: SummaryFilters = {
    ...datesOf(period), keyword: q, categoryId, accountId, type, status, international, needsReview, amountMin, amountMax, payeeOf, personOf,
  };
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined));
}

/** The view with every filter off: its dates, its search and whether Quick sort is open stay. */
export function withoutFilters({ period, q, sortOpen }: LedgerView): LedgerView {
  return { period, ...(q ? { q } : {}), sortOpen };
}

export function narrows(view: LedgerView): boolean {
  return Object.keys(filtersOf({ ...view, period: { kind: 'all' }, q: undefined })).length > 0;
}
