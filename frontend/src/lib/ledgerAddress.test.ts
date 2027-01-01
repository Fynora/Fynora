import { describe, expect, it } from 'vitest';
import { periodOf, readView, writeView, type LedgerView, type Period } from './ledgerAddress';

const ID = '11111111-2222-3333-4444-555555555555';
const read = (qs: string) => readView(new URLSearchParams(qs));
const back = (view: LedgerView) => readView(new URLSearchParams(writeView(view).toString()));
const all: LedgerView = { period: { kind: 'all' }, sortOpen: false };

describe('the address of the Transactions page', () => {
  it.each<[string, Period]>([
    ['all dates', { kind: 'all' }],
    ['a month', { kind: 'month', month: '2026-10' }],
    ['a day', { kind: 'day', day: '2026-10-05' }],
    ['a range', { kind: 'range', from: '2026-10-05', to: '2026-11-20' }],
    ['from a day on', { kind: 'range', from: '2026-10-05' }],
    ['up to a day', { kind: 'range', to: '2026-10-05' }],
  ])('keeps %s', (_, period) => {
    expect(back({ ...all, period })).toEqual({ ...all, period });
  });

  it.each<[string, Partial<LedgerView>]>([
    ['a search', { q: 'tea & 450' }],
    ['a category', { categoryId: ID }],
    ['a category by name', { categoryName: 'Food & Dining' }],
    ['an account', { accountId: ID }],
    ['money out', { type: 'EXPENSE' }],
    ['a kind', { status: 'TRANSFER' }],
    ['international', { international: true }],
    ['domestic', { international: false }],
    ['a category to check', { needsReview: true }],
    ['amounts', { amountMin: 0, amountMax: 450.5 }],
    ['a payee', { payeeOf: ID }],
    ['a person', { personOf: ID }],
    ['quick sort open', { sortOpen: true }],
  ])('keeps %s', (_, part) => {
    expect(back({ ...all, ...part })).toEqual({ ...all, ...part });
  });

  it('leaves nothing in the address for all dates and no filters', () => {
    expect(writeView(all).toString()).toBe('');
  });

  it('tells a month, a day and a range apart', () => {
    expect(read('from=2026-10-01&to=2026-10-31').period).toEqual({ kind: 'month', month: '2026-10' });
    expect(read('from=2026-10-05&to=2026-10-05').period).toEqual({ kind: 'day', day: '2026-10-05' });
    expect(read('from=2028-02-01&to=2028-02-29').period).toEqual({ kind: 'month', month: '2028-02' });
    expect(read('from=2028-02-01&to=2028-02-28').period).toEqual({ kind: 'range', from: '2028-02-01', to: '2028-02-28' });
    expect(read('from=2026-10-01').period).toEqual({ kind: 'range', from: '2026-10-01' });
    expect(read('to=2026-10-31').period).toEqual({ kind: 'range', to: '2026-10-31' });
    expect(read('from=2026-10-31&to=2026-10-01').period).toEqual({ kind: 'all' });
    expect(periodOf(undefined, undefined)).toEqual({ kind: 'all' });
  });

  it('ignores what it does not understand', () => {
    expect(read('type=BOTH&status=WRONG&intl=maybe&review=0&min=-5&max=lots&account=mine&sort=2&q=%20%20')).toEqual(all);
    expect(read('min=1e9&max=Infinity')).toEqual(all);
    expect(read('min=4.505')).toEqual(all);
  });

  it('drops amounts the wrong way round, as it does dates', () => {
    expect(read('min=500&max=100')).toEqual(all);
    expect(read('min=100&max=100')).toEqual({ ...all, amountMin: 100, amountMax: 100 });
  });
});
