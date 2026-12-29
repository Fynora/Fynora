import { describe, expect, it } from 'vitest';
import type { CategoryTotal, SummaryBucket, TransactionSummary } from '../api/endpoints';
import { barsOf, onDark, topCategories } from './summaryBars';

const cat = (categoryId: string | null, spending: number): CategoryTotal => ({ categoryId, spending, count: 1 });
const bucket = (period: string, spending: number, more: Partial<SummaryBucket> = {}): SummaryBucket =>
  ({ period, spending, received: 0, count: 1, categories: [cat('a', spending)], ...more });
const summary = (buckets: SummaryBucket[], categories: CategoryTotal[] = [cat('a', 1)]): TransactionSummary =>
  ({ count: 1, spending: 0, received: 0, categories, buckets, notCounted: { count: 0, waiting: 0, waitingCount: 0 }, friendBills: 0 });
const heights = (values: number[]) =>
  barsOf(summary(values.map((v, i) => bucket(`2026-0${i + 1}`, v))), 'month', {}).bars;

describe('the bars of the summary card', () => {
  it('shows each month from the first to the last, empty ones too', () => {
    const { bars, more } = barsOf(summary([bucket('2025-11', 10), bucket('2026-02', 20, { received: 5 })]), 'month', {});
    expect(bars.map((b) => [b.period, b.label, b.spending, b.received, b.empty])).toEqual([
      ['2025-11', 'Nov', 10, 0, false], ['2025-12', 'Dec', 0, 0, true], ['2026-01', 'Jan', 0, 0, true], ['2026-02', 'Feb', 20, 5, false],
    ]);
    expect(more).toBe(false);
  });

  it('keeps the newest 12 months and says when there are more', () => {
    const twelve = barsOf(summary([bucket('2026-01', 1), bucket('2026-12', 1)]), 'month', {});
    expect([twelve.bars.length, twelve.more]).toEqual([12, false]);
    const thirteen = barsOf(summary([bucket('2025-12', 1), bucket('2026-12', 1)]), 'month', {});
    expect([thirteen.bars.length, thirteen.bars[0].period, thirteen.more]).toEqual([12, '2026-01', true]);
  });

  it('shows every day of a month', () => {
    const { bars } = barsOf(summary([bucket('2026-02-10', 5)]), 'day', { dateFrom: '2026-02-01', dateTo: '2026-02-28' });
    expect(bars).toHaveLength(28);
    expect(bars[0]).toMatchObject({ period: '2026-02-01', label: '1', height: 0, empty: true });
    expect(bars[9]).toMatchObject({ period: '2026-02-10', label: '10', height: 1, empty: false });
  });

  it('shows only the days of a range, across a month end', () => {
    const { bars } = barsOf(summary([]), 'day', { dateFrom: '2026-10-30', dateTo: '2026-11-02' });
    expect(bars.map((b) => b.period)).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
  });

  it('has none when nothing matches', () => {
    expect(barsOf(summary([]), 'month', {})).toEqual({ bars: [], more: false });
  });

  it('colours the top four of the whole period and puts the rest in one grey part', () => {
    const whole = [cat('a', 50), cat('b', 40), cat('c', 30), cat('d', 20), cat('e', 10), cat(null, 5)];
    const { bars } = barsOf(summary([
      bucket('2026-10', 100, { categories: [cat('e', 60), cat('b', 30), cat(null, 10)] }),
      bucket('2026-11', 10, { categories: [cat('a', 10), cat('b', 0)] }),
    ], whole), 'month', {});
    expect(bars[0].parts).toEqual([{ categoryId: 'b', share: 0.3 }, { categoryId: null, share: 0.7 }]);
    expect(bars[1].parts).toEqual([{ categoryId: 'a', share: 1 }]);
  });

  it('cuts a bar more than twice the next tallest, and scales the rest to that one', () => {
    const [a, b, c] = heights([1000, 200, 100]);
    expect([a.cut, a.height]).toEqual([true, 1]);
    expect(b).toMatchObject({ cut: false, height: 0.8 });
    expect(c.height).toBeCloseTo(0.4);
  });

  it('does not cut one exactly twice as tall, one alone, or two the same', () => {
    expect(heights([200, 100]).map((b) => [b.cut, b.height])).toEqual([[false, 1], [false, 0.5]]);
    expect(heights([500]).map((b) => [b.cut, b.height])).toEqual([[false, 1]]);
    expect(heights([500, 0]).map((b) => [b.cut, b.height])).toEqual([[false, 1], [false, 0]]);
    expect(heights([500, 500, 1]).some((b) => b.cut)).toBe(false);
  });

  it('gives no height to nothing spent, and none below zero', () => {
    expect(heights([0, 0]).map((b) => b.height)).toEqual([0, 0]);
    expect(heights([-50, 100]).map((b) => b.height)).toEqual([0, 1]);
  });

  it('draws what was received when only money in is shown', () => {
    const { bars } = barsOf(summary([bucket('2026-10', 0, { received: 50 }), bucket('2026-11', 900, { received: 100 })]), 'month', {}, 'received');
    expect(bars.map((b) => [b.height, b.parts])).toEqual([[0.5, []], [1, []]]);
  });
});

describe('the categories of the summary card', () => {
  it('takes the first four and leaves out those at zero', () => {
    const categories = [cat('a', 50), cat('b', 40), cat('c', 30), cat('d', 20), cat('e', 10), cat('f', 0)];
    const { top, rest } = topCategories(summary([], categories));
    expect(top.map((c) => c.categoryId)).toEqual(['a', 'b', 'c', 'd']);
    expect(rest.map((c) => c.categoryId)).toEqual(['e']);
  });
});

it('lightens a colour for the dark card', () => {
  expect(onDark('#000000')).toBe('#616161');
  expect(onDark('#ffffff')).toBe('#ffffff');
});
