import { describe, expect, it } from 'vitest';
import { barsDates, datesOf, filtersOf, narrows, periodName, periodOf, up, withoutFilters, type LedgerView } from './ledgerView';

const ID = '11111111-2222-3333-4444-555555555555';
const all: LedgerView = { period: { kind: 'all' }, sortOpen: false };

describe('what the Transactions page shows', () => {
  it('tells a month, a day and a range apart', () => {
    expect(periodOf(undefined, undefined)).toEqual({ kind: 'all' });
    expect(periodOf('2026-10-05', '2026-10-05')).toEqual({ kind: 'day', day: '2026-10-05' });
    expect(periodOf('2028-02-01', '2028-02-29')).toEqual({ kind: 'month', month: '2028-02' });
    expect(periodOf('2028-02-01', '2028-02-28')).toEqual({ kind: 'range', from: '2028-02-01', to: '2028-02-28' });
    expect(periodOf('2026-10-01', undefined)).toEqual({ kind: 'range', from: '2026-10-01' });
    expect(periodOf(undefined, '2026-10-31')).toEqual({ kind: 'range', to: '2026-10-31' });
  });

  it('goes up one level', () => {
    expect(up({ kind: 'day', day: '2026-10-05' })).toEqual({ to: { kind: 'month', month: '2026-10' }, label: 'October 2026' });
    expect(up({ kind: 'month', month: '2026-10' })).toEqual({ to: { kind: 'all' }, label: 'All dates' });
    expect(up({ kind: 'range', from: '2026-10-05' })).toEqual({ to: { kind: 'all' }, label: 'All dates' });
    expect(up({ kind: 'all' })).toBeNull();
  });

  it('gives the dates the list asks for', () => {
    expect(datesOf({ kind: 'all' })).toEqual({});
    expect(datesOf({ kind: 'month', month: '2028-02' })).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
    expect(datesOf({ kind: 'day', day: '2026-10-05' })).toEqual({ dateFrom: '2026-10-05', dateTo: '2026-10-05' });
    expect(datesOf({ kind: 'range', from: '2026-10-05' })).toEqual({ dateFrom: '2026-10-05' });
  });

  it('draws a month by day, and a range by day up to 31 of them', () => {
    expect(barsDates({ kind: 'all' })).toEqual({ by: 'month' });
    expect(barsDates({ kind: 'month', month: '2026-10' })).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-10-31', by: 'day' });
    expect(barsDates({ kind: 'day', day: '2026-10-05' })).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-10-31', by: 'day' });
    expect(barsDates({ kind: 'range', from: '2026-10-05', to: '2026-11-04' }).by).toBe('day');
    expect(barsDates({ kind: 'range', from: '2026-10-05', to: '2026-11-05' })).toEqual({ dateFrom: '2026-10-05', dateTo: '2026-11-05', by: 'month' });
    expect(barsDates({ kind: 'range', from: '2026-10-05' })).toEqual({ dateFrom: '2026-10-05', by: 'month' });
  });

  it('names the dates shown', () => {
    expect(periodName({ kind: 'all' })).toBe('All dates');
    expect(periodName({ kind: 'month', month: '2026-09' })).toBe('September 2026');
    expect(periodName({ kind: 'day', day: '2026-09-05' })).toBe('5 Sep 2026');
    expect(periodName({ kind: 'range', from: '2026-09-05', to: '2026-10-20' })).toBe('5 Sep 2026 to 20 Oct 2026');
    expect(periodName({ kind: 'range', from: '2026-09-05' })).toBe('From 5 Sep 2026');
    expect(periodName({ kind: 'range', to: '2026-09-05' })).toBe('Up to 5 Sep 2026');
  });

  it('turns a view into the filters of a request', () => {
    expect(filtersOf(all)).toEqual({});
    expect(filtersOf({ period: { kind: 'day', day: '2026-10-05' }, q: 'tea', categoryId: ID, accountId: ID, type: 'INCOME', status: 'REFUND',
      international: false, needsReview: true, amountMin: 0, amountMax: 9, payeeOf: ID, personOf: ID, sortOpen: true }))
      .toEqual({ dateFrom: '2026-10-05', dateTo: '2026-10-05', keyword: 'tea', categoryId: ID, accountId: ID, type: 'INCOME', status: 'REFUND',
        international: false, needsReview: true, amountMin: 0, amountMax: 9, payeeOf: ID, personOf: ID });
  });

  it('knows whether a filter is on, dates, search and quick sort aside', () => {
    expect(narrows({ ...all, period: { kind: 'month', month: '2026-10' }, q: 'tea', sortOpen: true })).toBe(false);
    expect(narrows({ ...all, international: false })).toBe(true);
    expect(narrows({ ...all, amountMin: 0 })).toBe(true);
    expect(narrows({ ...all, payeeOf: ID })).toBe(true);
  });

  it('takes every filter off and leaves the dates, the search and Quick sort', () => {
    const view: LedgerView = { period: { kind: 'day', day: '2026-10-05' }, q: 'tea', categoryId: ID, international: false, amountMin: 0, sortOpen: true };
    expect(withoutFilters(view)).toEqual({ period: { kind: 'day', day: '2026-10-05' }, q: 'tea', sortOpen: true });
    expect(withoutFilters(all)).toEqual(all);
  });
});
