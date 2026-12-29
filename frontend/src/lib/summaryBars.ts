import type { CategoryTotal, TransactionSummary } from '../api/endpoints';
import { formatDate } from '../utils/date';
import { monthsBetween } from './ledgerAddress';

/** The bars of the Transactions summary card, worked out from the server's totals. Nothing here is money:
 *  only heights and shares of bars. */

export interface Bar {
  /** "2026-10", or "2026-10-05" for a day. */
  period: string;
  label: string;
  spending: number;
  received: number;
  /** Shares of the bar, adding up to 1. No category: everything outside the top four. */
  parts: { categoryId: string | null; share: number }[];
  /** From 0 to 1 of the space there is. */
  height: number;
  /** Taller than it is drawn. */
  cut: boolean;
  /** Nothing in it to open. */
  empty: boolean;
}

const MOST_MONTHS = 12;
const TOP = 4;
/** Where the second tallest bar ends when the tallest is cut, so the cut one still stands above it. */
const BELOW_CUT = 0.8;

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  const end = Date.parse(to);
  for (let at = Date.parse(from); at <= end; at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

export function topCategories(summary: TransactionSummary): { top: CategoryTotal[]; rest: CategoryTotal[] } {
  const spent = summary.categories.filter((c) => c.spending > 0);
  return { top: spent.slice(0, TOP), rest: spent.slice(TOP) };
}

function partsOf(categories: CategoryTotal[], top: string[]): Bar['parts'] {
  const spent = categories.filter((c) => c.spending > 0);
  const all = spent.reduce((sum, c) => sum + c.spending, 0);
  const share = (some: CategoryTotal[]) => some.reduce((sum, c) => sum + c.spending, 0) / all;
  const named = top.flatMap((id) => {
    const own = spent.filter((c) => c.categoryId === id);
    return own.length ? [{ categoryId: id, share: share(own) }] : [];
  });
  const others = spent.filter((c) => !c.categoryId || !top.includes(c.categoryId));
  return others.length ? [...named, { categoryId: null, share: share(others) }] : named;
}

/** `of` is what the bars stand for: money in alone has nothing spent to draw. */
export function barsOf(
  summary: TransactionSummary, by: 'month' | 'day', range: { dateFrom?: string; dateTo?: string }, of: 'spending' | 'received' = 'spending',
): { bars: Bar[]; more: boolean } {
  const { buckets } = summary;
  let periods: string[] = [];
  if (by === 'day') {
    if (range.dateFrom && range.dateTo) periods = daysBetween(range.dateFrom, range.dateTo);
  } else if (buckets.length) {
    periods = monthsBetween(buckets[0].period, buckets[buckets.length - 1].period).reverse();
  }
  const more = by === 'month' && periods.length > MOST_MONTHS;
  if (more) periods = periods.slice(-MOST_MONTHS);

  const found = new Map(buckets.map((b) => [b.period, b]));
  const amounts = periods.map((p) => Math.max(0, found.get(p)?.[of] ?? 0));
  const [tallest = 0, second = 0] = [...amounts].sort((a, b) => b - a);
  const cutting = second > 0 && tallest > 2 * second;
  const scale = cutting ? second / BELOW_CUT : tallest;
  const top = topCategories(summary).top.flatMap((c) => c.categoryId ?? []);

  return {
    more,
    bars: periods.map((period, i) => {
      const bucket = found.get(period);
      const cut = cutting && amounts[i] === tallest;
      return {
        period,
        label: by === 'day' ? String(Number(period.slice(8))) : formatDate(`${period}-01`, { month: 'short' }),
        spending: bucket?.spending ?? 0,
        received: bucket?.received ?? 0,
        parts: of === 'spending' && amounts[i] > 0 ? partsOf(bucket?.categories ?? [], top) : [],
        height: cut ? 1 : scale > 0 ? amounts[i] / scale : 0,
        cut,
        empty: !bucket,
      };
    }),
  };
}

/** A category's colour on the dark card: 62% of it and 38% white, or navy and slate would sink into it. */
export function onDark(hex: string): string {
  const part = (at: number) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.62 + 255 * 0.38).toString(16).padStart(2, '0');
  return `#${part(1)}${part(3)}${part(5)}`;
}
