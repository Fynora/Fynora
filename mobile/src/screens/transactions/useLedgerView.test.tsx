import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { categoriesApi, type SummaryFilters } from '../../api/endpoints';
import { drillFilter } from '../../lib/advancedReports/advancedFormat';
import { monthDateRange } from '../../lib/format';
import { allPaymentsFilters, seeAllFilters } from '../../lib/payeePattern';
import type { AppTabParamList, LedgerDrillThroughFilters } from '../../navigation/types';
import { useLedgerView } from './useLedgerView';

jest.mock('../../api/endpoints', () => ({ categoriesApi: { list: jest.fn() } }));
const list = jest.mocked(categoriesApi.list);

type Params = AppTabParamList['Transactions'];
const SEPTEMBER = { dateFrom: '2026-09-01', dateTo: '2026-09-30' };

let clients: QueryClient[] = [];
function open(params?: Params) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, rerender } = renderHook(({ at }: { at: Params }) => useLedgerView(at), { wrapper, initialProps: { at: params } });
  return { page: result, go: (at: Params) => rerender({ at }) };
}
const link = (filters: Partial<LedgerDrillThroughFilters>, nonce = 1): Params => ({ filters: { label: 'x', ...filters, nonce } });

beforeEach(() => { list.mockReset().mockResolvedValue([{ id: 'c-dining', name: 'Dining' }] as never); });
afterEach(() => { clients.forEach((c) => c.clear()); clients = []; });

it('opens on everything', () => {
  expect(open().page.current).toMatchObject({ view: { period: { kind: 'all' }, sortOpen: false }, filters: {}, arrived: null, seed: { text: '' } });
});

describe('every way into the screen asks for what it promised', () => {
  const question = { id: 'vpa:sample|EXPENSE', anchorTransactionId: 't1', payee: 'Sample', kind: 'PERSON_PAID' } as const;
  const ways: [string, Params, SummaryFilters][] = [
    ['Budgets: a category this month', link({ categoryId: 'c9', ...SEPTEMBER }), { categoryId: 'c9', ...SEPTEMBER }],
    ['Classic dashboard: a slice of the ring', link({ categoryName: 'Dining', ...SEPTEMBER }), { categoryId: 'c-dining', ...SEPTEMBER }],
    ['Classic dashboard: everything', { everything: 1 }, {}],
    ['Classic dashboard, Money flow and Review: See all', { filters: seeAllFilters(question, 1) }, { payeeOf: 't1' }],
    ['Money flow: everything', { everything: 1 }, {}],
    ['Money flow: a category in a month', link({ categoryId: 'c9', categoryName: 'Dining', ...monthDateRange('2026-09') }), { categoryId: 'c9', ...SEPTEMBER }],
    ['Money flow: a month', link(monthDateRange('2026-09')), SEPTEMBER],
    ['Investments: twelve months', link({ categoryId: 'c9', dateFrom: '2025-10-01', dateTo: '2026-09-30' }), { categoryId: 'c9', dateFrom: '2025-10-01', dateTo: '2026-09-30' }],
    ['Person: all payments', { filters: allPaymentsFilters({ personKey: 'vpa:sample', label: 'Sample', paymentTxnId: 't2' }, 1) }, { personOf: 't2' }],
    ['Reports: a category', link({ categoryName: 'dining', ...SEPTEMBER }), { categoryId: 'c-dining', ...SEPTEMBER }],
    ['Reports: a merchant', link({ keyword: 'tea shop', ...SEPTEMBER }), { keyword: 'tea shop', ...SEPTEMBER }],
    ['Advanced reports: a category', { filters: { ...drillFilter({ from: '2026-09-01', to: '2026-09-30', categoryName: 'Dining', keyword: null }, 'x'), nonce: 1 } }, { categoryId: 'c-dining', ...SEPTEMBER }],
    ['Accounts: one account', link({ accountId: 'a1' }), { accountId: 'a1' }],
    ['Import: this statement', link({ accountId: 'a1', dateFrom: '2026-08-15', dateTo: '2026-09-14' }), { accountId: 'a1', dateFrom: '2026-08-15', dateTo: '2026-09-14' }],
    ['Import: an unknown account', link({ accountId: undefined, ...SEPTEMBER }), SEPTEMBER],
    ['Insights: a row', link({ keyword: 'tea shop' }), { keyword: 'tea shop' }],
    ['Sealed pass: everything', { everything: 1 }, {}],
    ['Sealed pass: a category and its dates', link({ categoryId: 'c9', categoryName: 'Dining', ...SEPTEMBER }), { categoryId: 'c9', ...SEPTEMBER }],
  ];
  it.each(ways)('%s', async (_, params, asked) => {
    const { page } = open(params);
    await waitFor(() => expect(page.current.filters).toEqual(asked));
  });
});

describe('a link', () => {
  it('replaces everything left from before', () => {
    const { page, go } = open();
    act(() => page.current.setSearch('milk'));
    act(() => page.current.setPeriod({ kind: 'month', month: '2026-03' }));
    act(() => page.current.setFilter({ type: 'INCOME', status: 'REFUND', accountId: 'a9', amountMin: 5, amountMax: 9, international: true, needsReview: true }));
    go(link({ categoryId: 'c9' }));
    expect(page.current.filters).toEqual({ categoryId: 'c9' });
    expect(page.current.seed.text).toBe('');
  });

  it('applies once, and again only when it is pressed again', () => {
    const { page, go } = open(link({ accountId: 'a1' }, 5));
    act(() => page.current.setFilter({ accountId: undefined }));
    go(link({ accountId: 'a1' }, 5));
    expect(page.current.filters).toEqual({});
    go(link({ accountId: 'a1' }, 6));
    expect(page.current.filters).toEqual({ accountId: 'a1' });
  });

  it('for everything clears everything, once', () => {
    const { page, go } = open(link({ accountId: 'a1', keyword: 'tea' }, 5));
    const before = page.current.seed.version;
    go({ everything: 6 });
    expect(page.current.filters).toEqual({});
    expect(page.current.seed.text).toBe('');
    expect(page.current.seed.version).toBeGreaterThan(before);
    act(() => page.current.setFilter({ type: 'INCOME' }));
    go({ everything: 6 });
    expect(page.current.filters).toEqual({ type: 'INCOME' });
  });

  it('puts its search in the box', () => {
    const { page } = open(link({ keyword: 'tea shop' }));
    expect(page.current.seed.text).toBe('tea shop');
  });

  it('drops the dates an earlier search set aside', () => {
    const { page, go } = open(link(SEPTEMBER, 1));
    act(() => page.current.setSearch('milk'));
    go(link({ keyword: 'tea' }, 2));
    act(() => page.current.setSearch(''));
    expect(page.current.view.period).toEqual({ kind: 'all' });
  });
});

describe('a category given by name', () => {
  it('waits for the categories', async () => {
    let answer: (v: never) => void = () => {};
    list.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { page } = open(link({ categoryName: 'Dining', ...SEPTEMBER }));
    expect(page.current.filters).toBeNull();
    await act(async () => answer([{ id: 'c-dining', name: 'Dining' }] as never));
    await waitFor(() => expect(page.current.filters).toEqual({ categoryId: 'c-dining', ...SEPTEMBER }));
    expect(page.current.view.categoryId).toBe('c-dining');
  });

  it.each([
    ['no category has that name', () => list.mockResolvedValue([])],
    ['the categories cannot be loaded', () => list.mockRejectedValue(new Error('down'))],
  ])('is left out when %s', async (_, set) => {
    set();
    const { page } = open(link({ categoryName: 'Gone', ...SEPTEMBER }));
    await waitFor(() => expect(page.current.filters).toEqual(SEPTEMBER));
  });

  it('does not come back after it is taken off', async () => {
    const { page } = open(link({ categoryName: 'Dining' }));
    await waitFor(() => expect(page.current.view.categoryId).toBe('c-dining'));
    act(() => page.current.setFilter({ categoryId: undefined }));
    expect(page.current.filters).toEqual({});
  });
});

describe('a search', () => {
  it('looks through all dates, and puts them back when it is cleared', () => {
    const { page } = open(link(SEPTEMBER));
    act(() => page.current.setSearch(' tea '));
    expect(page.current.filters).toEqual({ keyword: 'tea' });
    act(() => page.current.setSearch('teas'));
    act(() => page.current.setSearch('  '));
    expect(page.current.filters).toEqual(SEPTEMBER);
  });

  it('keeps both when a link has both', () => {
    const { page } = open(link({ keyword: 'tea', ...SEPTEMBER }));
    act(() => page.current.setSearch('milk'));
    expect(page.current.filters).toEqual({ keyword: 'milk', ...SEPTEMBER });
    act(() => page.current.setSearch(''));
    expect(page.current.filters).toEqual(SEPTEMBER);
  });

  it('keeps dates chosen during it', () => {
    const { page } = open(link(SEPTEMBER));
    act(() => page.current.setSearch('tea'));
    act(() => page.current.setPeriod({ kind: 'month', month: '2026-08' }));
    act(() => page.current.setSearch(''));
    expect(page.current.view.period).toEqual({ kind: 'month', month: '2026-08' });
  });

  it('typed in the box does not refill the box; cleared by a button does', () => {
    const { page } = open(link(SEPTEMBER));
    const { version } = page.current.seed;
    act(() => page.current.setSearch('tea'));
    expect(page.current.seed.version).toBe(version);
    act(() => page.current.clearSearch());
    expect(page.current.seed).toEqual({ text: '', version: version + 1 });
    expect(page.current.filters).toEqual(SEPTEMBER);
  });
});

describe('one payee', () => {
  const payee = link({ payeeOf: 't1', payeeKey: 'k', label: 'Payments to Sample' });

  it('stays while other filters change, and is forgotten when it is taken off', () => {
    const { page } = open(payee);
    act(() => page.current.setFilter({ type: 'EXPENSE' }));
    act(() => page.current.setPeriod({ kind: 'month', month: '2026-08' }));
    expect(page.current.filters).toMatchObject({ payeeOf: 't1', type: 'EXPENSE' });
    expect(page.current.arrived?.label).toBe('Payments to Sample');
    act(() => page.current.setFilter({ payeeOf: undefined, personOf: undefined }));
    expect(page.current.filters).toEqual({ type: 'EXPENSE', dateFrom: '2026-08-01', dateTo: '2026-08-31' });
    expect(page.current.arrived).toBeNull();
  });
});

it('clears the filters and keeps the dates and the search', () => {
  const { page } = open(link({ keyword: 'tea', accountId: 'a1', payeeOf: 't1', ...SEPTEMBER }));
  act(() => page.current.clearFilters());
  expect(page.current.filters).toEqual({ keyword: 'tea', ...SEPTEMBER });
});

it('shows everything', () => {
  const { page } = open(link({ keyword: 'tea', accountId: 'a1', ...SEPTEMBER }));
  act(() => page.current.showEverything());
  expect(page.current.filters).toEqual({});
  expect(page.current.seed.text).toBe('');
});

it('gives the same functions and filters while nothing changed', () => {
  const { page, go } = open(link({ accountId: 'a1' }));
  const first = page.current;
  go(link({ accountId: 'a1' }));
  expect(page.current.filters).toBe(first.filters);
  expect(page.current.setFilter).toBe(first.setFilter);
  expect(page.current.setPeriod).toBe(first.setPeriod);
});

it('does not wait for the categories while there is no connection, and uses them when they come', async () => {
  onlineManager.setOnline(false);
  const { page } = open(link({ categoryName: 'Dining', ...SEPTEMBER }));
  expect(page.current.filters).toEqual(SEPTEMBER);
  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(page.current.filters).toEqual({ categoryId: 'c-dining', ...SEPTEMBER }));
});
