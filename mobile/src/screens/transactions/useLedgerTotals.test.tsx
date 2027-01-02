import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { transactionsApi, type SummaryFilters } from '../../api/endpoints';
import { filtersOf, type LedgerView } from '../../lib/ledgerView';
import type { Transaction } from '../../types';
import { aPayment, someTotals } from '../../test/ledgerData';
import { useLedgerTotals } from './useLedgerTotals';

jest.mock('../../api/endpoints', () => ({ transactionsApi: { summary: jest.fn() } }));
const summary = jest.mocked(transactionsApi.summary);

interface Asked { view: LedgerView; filters?: SummaryFilters | null; rows?: Transaction[]; old?: boolean }
const ALL: LedgerView = { period: { kind: 'all' }, sortOpen: false };
const DECEMBER: LedgerView = { period: { kind: 'month', month: '2026-12' }, sortOpen: false };
const dates = { dateFrom: '2026-12-01', dateTo: '2026-12-31' };

let clients: QueryClient[] = [];
function open(first: Asked) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const use = ({ view, filters = filtersOf(view), rows = [], old = false }: Asked) => useLedgerTotals(view, filters, rows, old);
  const { result, rerender } = renderHook(use, { wrapper, initialProps: first });
  return { totals: result, ask: (next: Asked) => rerender(next) };
}
const bucket = (period: string, spending: number) => ({ period, spending, received: 0, count: 1, categories: [] });
const asks = () => summary.mock.calls.map(([filters, by]) => [by, filters]);

beforeEach(() => { summary.mockReset().mockResolvedValue(someTotals()); });
afterEach(() => { clients.forEach((c) => c.clear()); clients = []; act(() => onlineManager.setOnline(true)); });

it('asks once for everything when it opens on all dates', async () => {
  const { totals } = open({ view: ALL });
  await waitFor(() => expect(totals.current.figures?.spending).toBe(48210));
  expect(totals.current.bars).toBe(totals.current.figures);
  expect(asks()).toEqual([['month', {}]]);
});

it('lists the months that have payments, newest first', async () => {
  summary.mockResolvedValue(someTotals({ buckets: [bucket('2025-11', 1), bucket('2026-12', 2)] }));
  const { totals } = open({ view: ALL });
  await waitFor(() => expect(totals.current.months).toEqual(['2026-12', '2025-11']));
});

it('gives no figure of other filters while new ones load', async () => {
  const { totals, ask } = open({ view: ALL });
  await waitFor(() => expect(totals.current.figures).toBeDefined());
  summary.mockReturnValue(new Promise(() => {}));
  ask({ view: { ...ALL, type: 'INCOME' } });
  expect(totals.current).toMatchObject({ figures: undefined, bars: undefined, categoryCounts: undefined, failed: false });
});

it('gives none while the filters are not known, though everything is', async () => {
  const { totals, ask } = open({ view: ALL });
  await waitFor(() => expect(totals.current.figures).toBeDefined());
  ask({ view: ALL, filters: null });
  expect(totals.current).toMatchObject({ figures: undefined, bars: undefined, categoryCounts: undefined });
});

it('keeps the bars of the month for a day in it, with the figures of the day', async () => {
  summary.mockImplementation((f) => Promise.resolve(someTotals({ spending: f.dateFrom === f.dateTo ? 5 : 31 })));
  const { totals } = open({ view: { period: { kind: 'day', day: '2026-12-25' }, type: 'EXPENSE', sortOpen: false } });
  await waitFor(() => expect(totals.current).toMatchObject({ figures: { spending: 5 }, bars: { spending: 31 } }));
  expect(asks()).toContainEqual(['day', { type: 'EXPENSE', dateFrom: '2026-12-25', dateTo: '2026-12-25' }]);
  expect(asks()).toContainEqual(['day', { type: 'EXPENSE', ...dates }]);
});

it('leaves the chosen category out of the amounts beside the categories', async () => {
  const food = [{ categoryId: 'c-food', spending: 9, count: 1 }];
  summary.mockImplementation((f) => Promise.resolve(someTotals({ categories: f.categoryId ? [] : food })));
  const { totals } = open({ view: { ...DECEMBER, categoryId: 'c-food' } });
  await waitFor(() => expect(totals.current.categoryCounts).toEqual(food));
  expect(asks()).toContainEqual(['day', dates]);
});

it('fails without a figure, and asks again only for what failed', async () => {
  summary.mockImplementation((f) => (f.type ? Promise.reject(new Error('down')) : Promise.resolve(someTotals())));
  const { totals } = open({ view: { ...ALL, type: 'EXPENSE' } });
  await waitFor(() => expect(totals.current.failed).toBe(true));
  expect(totals.current.figures).toBeUndefined();
  summary.mockClear().mockResolvedValue(someTotals());
  act(() => totals.current.retry());
  await waitFor(() => expect(totals.current.failed).toBe(false));
  expect(asks()).toEqual([['month', { type: 'EXPENSE' }]]);
});

it('reads each of them again once', async () => {
  const { totals } = open({ view: DECEMBER, rows: [aPayment({ id: 't1' })] });
  await waitFor(() => expect(totals.current.figures).toBeDefined());
  summary.mockClear();
  await act(async () => { totals.current.refresh(); });
  expect(asks()).toHaveLength(2);
  expect(asks()).toEqual(expect.arrayContaining([['month', {}], ['day', dates]]));
});

describe('the days on screen', () => {
  const rows = [aPayment({ id: 't1', date: '2026-12-25' }), aPayment({ id: 't2', date: '2026-11-02' })];

  it('take their totals from the bars inside a month', async () => {
    summary.mockResolvedValue(someTotals({ buckets: [bucket('2026-12-25', 379)] }));
    const { totals } = open({ view: DECEMBER, rows: [rows[0]] });
    await waitFor(() => expect(totals.current.dayTotals.get('2026-12-25')?.spending).toBe(379));
    expect(asks().filter(([by]) => by === 'day')).toEqual([['day', dates]]);
  });

  it('are asked for from the oldest to the newest over a longer time', async () => {
    summary.mockImplementation((_, by) => Promise.resolve(someTotals({ buckets: by === 'day' ? [bucket('2026-11-02', 7)] : [] })));
    const { totals } = open({ view: { ...ALL, type: 'EXPENSE' }, rows });
    await waitFor(() => expect(totals.current.dayTotals.get('2026-11-02')?.spending).toBe(7));
    expect(asks()).toContainEqual(['day', { type: 'EXPENSE', dateFrom: '2026-11-02', dateTo: '2026-12-25' }]);
  });

  it('keep theirs while older days load, but not while another filter does', async () => {
    summary.mockResolvedValue(someTotals({ buckets: [bucket('2026-12-25', 379)] }));
    const { totals, ask } = open({ view: ALL, rows: [rows[0]] });
    await waitFor(() => expect(totals.current.dayTotals.size).toBe(1));
    summary.mockReturnValue(new Promise(() => {}));
    ask({ view: ALL, rows });
    expect(totals.current.dayTotals.size).toBe(1);
    ask({ view: { ...ALL, type: 'INCOME' }, rows });
    expect(totals.current.dayTotals.size).toBe(0);
  });

  it('have none while the rows are those of the search before', async () => {
    const { ask, totals } = open({ view: { ...ALL, q: 'tea' }, rows, old: true });
    await waitFor(() => expect(totals.current.figures).toBeDefined());
    expect(asks().some(([by]) => by === 'day')).toBe(false);
    ask({ view: { ...ALL, q: 'tea' }, rows });
    await waitFor(() => expect(asks().some(([by]) => by === 'day')).toBe(true));
  });
});

it('refreshing says whether it worked, and keeps the totals when it did not', async () => {
  const { totals } = open({ view: ALL });
  await waitFor(() => expect(totals.current.figures).toBeDefined());
  let worked: unknown;
  await act(async () => { worked = await totals.current.refresh(); });
  expect(worked).toBe(true);
  summary.mockRejectedValue(new Error('down'));
  await act(async () => { worked = await totals.current.refresh(); });
  expect(worked).toBe(false);
  expect(totals.current).toMatchObject({ failed: false, figures: { spending: 48210 } });
});

it('has failed, not still loading, with no connection', () => {
  onlineManager.setOnline(false);
  expect(open({ view: DECEMBER }).totals.current).toMatchObject({ figures: undefined, failed: true });
});
