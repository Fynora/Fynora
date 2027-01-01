import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { transactionsApi, type SummaryFilters } from '../../api/endpoints';
import { DEFAULT_LEDGER_FILTERS } from '../../lib/ledgerDefaults';
import { aPage, aPayment } from '../../test/ledgerData';
import { useLedgerList } from './useLedgerList';

jest.mock('../../api/endpoints', () => ({ transactionsApi: { search: jest.fn() } }));
const search = jest.mocked(transactionsApi.search);

let clients: QueryClient[] = [];
function open(filters: SummaryFilters | null, saved?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  if (saved) client.setQueryData(['transactions', DEFAULT_LEDGER_FILTERS], saved);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, rerender } = renderHook(({ f }: { f: SummaryFilters | null }) => useLedgerList(f), { wrapper, initialProps: { f: filters } });
  return { list: result, ask: (f: SummaryFilters | null) => rerender({ f }), client };
}
const ids = (r: { current: ReturnType<typeof useLedgerList> }) => r.current.rows.map((t) => t.id);
const never = () => new Promise<never>(() => {});

beforeEach(() => { search.mockReset().mockResolvedValue(aPage([aPayment({ id: 't1' })])); });
afterEach(() => { clients.forEach((c) => c.clear()); clients = []; });

it('keeps the key that Home warms and the phone saves', async () => {
  const { list, client } = open({});
  await waitFor(() => expect(ids(list)).toEqual(['t1']));
  expect(client.getQueryData(['transactions', DEFAULT_LEDGER_FILTERS])).toBeDefined();
  expect(search).toHaveBeenCalledWith({ ...DEFAULT_LEDGER_FILTERS, page: 0 });
});

it('asks for nothing and shows nothing while the filters are not known, even with a list saved', () => {
  const { list } = open(null, { pages: [aPage([aPayment({ id: 'saved' })])], pageParams: [0] });
  expect(list.current).toMatchObject({ rows: [], loading: true, failed: false, hasMore: false });
  expect(search).not.toHaveBeenCalled();
});

it('continues after the last row, and shows a row once', async () => {
  search.mockResolvedValueOnce(aPage([aPayment({ id: 't1' }), aPayment({ id: 't2' })], { totalElements: 3, totalPages: 2 }))
    .mockResolvedValueOnce(aPage([aPayment({ id: 't2' }), aPayment({ id: 't3' })]));
  const { list } = open({ type: 'EXPENSE' });
  await waitFor(() => expect(list.current.hasMore).toBe(true));
  act(() => list.current.showMore());
  await waitFor(() => expect(ids(list)).toEqual(['t1', 't2', 't3']));
  expect(search).toHaveBeenLastCalledWith({ ...DEFAULT_LEDGER_FILTERS, type: 'EXPENSE', page: 1, after: 't2' });
  act(() => list.current.showMore());
  expect(search).toHaveBeenCalledTimes(2);
});

it('keeps the rows when more of them fail to load, and tries those again', async () => {
  search.mockResolvedValueOnce(aPage([aPayment({ id: 't1' })], { totalElements: 2, totalPages: 2 })).mockRejectedValueOnce(new Error('down'));
  const { list } = open({});
  await waitFor(() => expect(list.current.hasMore).toBe(true));
  act(() => list.current.showMore());
  await waitFor(() => expect(list.current.moreFailed).toBe(true));
  expect(list.current).toMatchObject({ failed: false, loading: false });
  expect(ids(list)).toEqual(['t1']);
  search.mockResolvedValueOnce(aPage([aPayment({ id: 't2' })]));
  act(() => list.current.showMore());
  await waitFor(() => expect(ids(list)).toEqual(['t1', 't2']));
});

it('says it failed when there is nothing to show, and can be tried again', async () => {
  search.mockRejectedValueOnce(new Error('down'));
  const { list } = open({});
  await waitFor(() => expect(list.current.failed).toBe(true));
  expect(list.current.loading).toBe(false);
  act(() => list.current.retry());
  await waitFor(() => expect(ids(list)).toEqual(['t1']));
});

describe('while a changed filter loads', () => {
  it('keeps the rows when only the search changed, and asks for no more of them', async () => {
    search.mockResolvedValueOnce(aPage([aPayment({ id: 't1' })], { totalElements: 9, totalPages: 9 }));
    const { list, ask } = open({ keyword: 'a' });
    await waitFor(() => expect(ids(list)).toEqual(['t1']));
    search.mockImplementation(never);
    ask({ keyword: 'ab' });
    expect(list.current).toMatchObject({ old: true, loading: false, hasMore: false });
    expect(ids(list)).toEqual(['t1']);
    act(() => list.current.showMore());
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('does not keep them when anything else changed', async () => {
    const { list, ask } = open({ keyword: 'a' });
    await waitFor(() => expect(ids(list)).toEqual(['t1']));
    search.mockImplementation(never);
    ask({ keyword: 'a', type: 'INCOME' });
    expect(list.current).toMatchObject({ rows: [], loading: true, old: false });
  });

  it('does not keep a search that found nothing', async () => {
    search.mockResolvedValueOnce(aPage([]));
    const { list, ask } = open({ keyword: 'zz' });
    await waitFor(() => expect(list.current.loading).toBe(false));
    search.mockImplementation(never);
    ask({ keyword: 'z' });
    expect(list.current).toMatchObject({ rows: [], loading: true });
  });
});

it('opens a list saved by an earlier version of the app', () => {
  search.mockImplementation(never);
  const { list } = open({}, { pages: [aPage([aPayment({ id: 'saved' })], { totalElements: 5, totalPages: 5 })], pageParams: [0] });
  expect(ids(list)).toEqual(['saved']);
});

it('refreshing says whether it worked', async () => {
  const { list } = open({});
  await waitFor(() => expect(ids(list)).toEqual(['t1']));
  search.mockRejectedValueOnce(new Error('down'));
  await act(async () => { expect(await list.current.refresh()).toBe(false); });
  expect(ids(list)).toEqual(['t1']);
  await act(async () => { expect(await list.current.refresh()).toBe(true); });
});
