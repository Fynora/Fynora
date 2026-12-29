import type { SummaryFilters } from '../api/endpoints';
import { formatDate } from '../utils/date';
import { lastDayOf } from '../pages/reportSections/reportFormat';
import { parseLedgerUrlFilters } from './ledgerUrlFilters';

/**
 * What the Transactions page shows, read from its address and written back to it. The address is the
 * only copy: the page keeps none of this in its own state, so Back, a reload and a link all agree.
 */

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

const STATUSES: ReadonlySet<string> = new Set(['OK', 'TRANSFER', 'INVESTMENT_TRANSFER', 'REFUND', 'REVERSAL', 'DUPLICATE', 'SUPERSEDED']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Rupees with at most two decimals; no sign and no exponent. */
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

/** The most days a chosen range can have and still be drawn one bar a day. */
const MOST_DAY_BARS = 31;

const pad = (n: number) => String(n).padStart(2, '0');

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

/** Both ends included, newest first; none when the last month is before the first. */
export function monthsBetween(first: string, last: string): string[] {
  const months: string[] = [];
  let [y, m] = last.split('-').map(Number);
  while (`${y}-${pad(m)}` >= first) {
    months.push(`${y}-${pad(m)}`);
    m -= 1;
    if (m === 0) { y -= 1; m = 12; }
  }
  return months;
}

function amount(text: string | null): number | undefined {
  return text !== null && AMOUNT.test(text) ? Number(text) : undefined;
}

export function readView(params: URLSearchParams): LedgerView {
  const known = parseLedgerUrlFilters(params);
  const view: LedgerView = { period: periodOf(known.dateFrom, known.dateTo), sortOpen: params.get('sort') === '1' };
  const q = params.get('q')?.trim();
  if (q) view.q = q;
  if (known.categoryId) view.categoryId = known.categoryId;
  if (known.categoryName) view.categoryName = known.categoryName;
  if (known.payeeOf) view.payeeOf = known.payeeOf;
  if (known.personOf) view.personOf = known.personOf;
  const account = params.get('account')?.trim();
  if (account && UUID.test(account)) view.accountId = account;
  const type = params.get('type');
  if (type === 'EXPENSE' || type === 'INCOME') view.type = type;
  const status = params.get('status');
  if (status && STATUSES.has(status)) view.status = status;
  const intl = params.get('intl');
  if (intl === '1' || intl === '0') view.international = intl === '1';
  if (params.get('review') === '1') view.needsReview = true;
  const [min, max] = [amount(params.get('min')), amount(params.get('max'))];
  // The wrong way round they would match nothing, which reads as "you have no payments".
  if (min === undefined || max === undefined || min <= max) {
    if (min !== undefined) view.amountMin = min;
    if (max !== undefined) view.amountMax = max;
  }
  return view;
}

export function writeView(view: LedgerView): URLSearchParams {
  const { dateFrom, dateTo } = datesOf(view.period);
  const parts: [string, string | undefined][] = [
    ['q', view.q],
    ['from', dateFrom],
    ['to', dateTo],
    ['categoryId', view.categoryId],
    ['category', view.categoryId ? undefined : view.categoryName],
    ['account', view.accountId],
    ['type', view.type],
    ['status', view.status],
    ['intl', view.international === undefined ? undefined : view.international ? '1' : '0'],
    ['review', view.needsReview && '1'],
    ['min', view.amountMin?.toString()],
    ['max', view.amountMax?.toString()],
    ['payee', view.payeeOf],
    ['person', view.personOf],
    ['sort', view.sortOpen ? '1' : undefined],
  ];
  return new URLSearchParams(parts.filter((p): p is [string, string] => !!p[1]));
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
