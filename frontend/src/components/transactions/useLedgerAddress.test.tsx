import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { categoriesApi } from '../../api/endpoints';
import { useLedgerAddress } from './useLedgerAddress';

vi.mock('../../api/endpoints', () => ({ categoriesApi: { list: vi.fn() } }));

const ID = '11111111-2222-3333-4444-555555555555';
const PAGE = '/app/transactions';

function open(entries: (string | { pathname: string; search?: string; state?: unknown })[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>{children}</MemoryRouter></QueryClientProvider>
  );
  return renderHook(() => ({ ...useLedgerAddress(), at: useLocation(), go: useNavigate() }), { wrapper }).result;
}

describe('useLedgerAddress', () => {
  beforeEach(() => { vi.mocked(categoriesApi.list).mockReset().mockResolvedValue([{ id: ID, name: 'Food & Dining' } as never]); });

  it('adds a step to the history for new dates, and none for a filter', () => {
    const page = open(['/app', PAGE]);
    act(() => page.current.setPeriod({ kind: 'month', month: '2026-10' }));
    act(() => page.current.setFilter({ type: 'EXPENSE' }));
    expect(page.current.view).toMatchObject({ period: { kind: 'month', month: '2026-10' }, type: 'EXPENSE' });
    act(() => { void page.current.go(-1); });
    expect(page.current.at.pathname + page.current.at.search).toBe(PAGE);
    act(() => { void page.current.go(-1); });
    expect(page.current.at.pathname).toBe('/app');
  });

  it('goes back to the page before the search, not to one letter less', () => {
    const page = open(['/app', `${PAGE}?from=2026-10-01&to=2026-10-31`]);
    for (const q of ['s', 'sw', 'swi']) act(() => page.current.setSearch(q));
    expect(page.current.view.q).toBe('swi');
    act(() => { void page.current.go(-1); });
    expect(page.current.at.pathname).toBe('/app');
  });

  it('searches all dates, and puts the dates back when the search is cleared', () => {
    const page = open([`${PAGE}?from=2026-10-01&to=2026-10-31&type=INCOME`]);
    act(() => page.current.setSearch('tea'));
    expect(page.current.view).toMatchObject({ q: 'tea', type: 'INCOME', period: { kind: 'all' } });
    expect(page.current.at.state).toEqual({ beforeSearch: { from: '2026-10-01', to: '2026-10-31' } });
    act(() => page.current.setFilter({ accountId: ID }));
    act(() => page.current.setSearch('teas'));
    act(() => page.current.setSearch('  '));
    expect(page.current.view).toMatchObject({ type: 'INCOME', accountId: ID, period: { kind: 'month', month: '2026-10' } });
    expect(page.current.view.q).toBeUndefined();
    expect(page.current.at.state).toEqual({});
  });

  it('keeps dates chosen during a search when it is cleared', () => {
    const page = open([`${PAGE}?from=2026-10-01&to=2026-10-31`]);
    act(() => page.current.setSearch('tea'));
    act(() => page.current.setPeriod({ kind: 'month', month: '2026-08' }));
    act(() => page.current.setSearch(''));
    expect(page.current.view.period).toEqual({ kind: 'month', month: '2026-08' });
  });

  it('keeps both the search and the dates of a link that has both', () => {
    const page = open([`${PAGE}?q=tea&from=2026-10-01&to=2026-10-31`]);
    expect(page.current.view).toMatchObject({ q: 'tea', period: { kind: 'month', month: '2026-10' } });
    act(() => page.current.setSearch('milk'));
    expect(page.current.view.period).toEqual({ kind: 'month', month: '2026-10' });
    act(() => page.current.setSearch(''));
    expect(page.current.view.period).toEqual({ kind: 'month', month: '2026-10' });
  });

  it('does nothing for the search it already has', () => {
    const page = open([`${PAGE}?q=tea`]);
    const key = page.current.at.key;
    act(() => page.current.setSearch(' tea '));
    expect(page.current.at.key).toBe(key);
  });

  it('takes a payee or a person out of the address, and forgets the name that came with the link', () => {
    const page = open([{ pathname: PAGE, search: `?payee=${ID}&type=EXPENSE`, state: { payee: 'Sample Shop', incoming: false } }]);
    act(() => page.current.setPeriod({ kind: 'month', month: '2026-10' }));
    expect(page.current.at.state).toEqual({ payee: 'Sample Shop', incoming: false });
    act(() => page.current.setFilter({ payeeOf: undefined, personOf: undefined }));
    expect(page.current.at.search).toBe('?from=2026-10-01&to=2026-10-31&type=EXPENSE');
    expect(page.current.at.state).toEqual({});
  });

  it.each([
    ['taking it off', (page: ReturnType<typeof useLedgerAddress>) => page.setFilter({ payeeOf: undefined, personOf: undefined })],
    ['clearing the filters', (page: ReturnType<typeof useLedgerAddress>) => page.clearFilters()],
  ])('%s leaves a person or payee with a step, so Back returns to them', (_, leave) => {
    const page = open([{ pathname: PAGE, search: `?person=${ID}`, state: { payee: 'Sample Name' } }]);
    act(() => leave(page.current));
    expect(page.current.view.personOf).toBeUndefined();
    act(() => { void page.current.go(-1); });
    expect(page.current.view.personOf).toBe(ID);
    expect(page.current.at.state).toEqual({ payee: 'Sample Name' });
  });

  it('clears the filters and keeps the dates and the search', () => {
    const page = open([`${PAGE}?q=tea&from=2026-10-01&to=2026-10-31&type=INCOME&min=5&account=${ID}&person=${ID}&sort=1`]);
    act(() => page.current.clearFilters());
    expect(page.current.view).toEqual({ q: 'tea', period: { kind: 'month', month: '2026-10' }, sortOpen: true });
  });

  it('shows everything, with Back returning to what was there', () => {
    const page = open([`${PAGE}?q=tea&type=INCOME`]);
    act(() => page.current.showEverything());
    expect(page.current.at.search).toBe('');
    act(() => { void page.current.go(-1); });
    expect(page.current.view).toMatchObject({ q: 'tea', type: 'INCOME' });
  });

  it('waits for the categories when a link names one, then filters by it', async () => {
    const page = open([`${PAGE}?category=food%20%26%20dining&from=2026-10-01&to=2026-10-31`]);
    expect(page.current.filters).toBeNull();
    await waitFor(() => expect(page.current.filters).toEqual({ categoryId: ID, dateFrom: '2026-10-01', dateTo: '2026-10-31' }));
    expect(page.current.view).toEqual({ categoryId: ID, period: { kind: 'month', month: '2026-10' }, sortOpen: false });
    act(() => page.current.setFilter({ categoryId: undefined }));
    expect(page.current.at.search).toBe('?from=2026-10-01&to=2026-10-31');
  });

  it('shows the dates without a category when the name matches none', async () => {
    const page = open([`${PAGE}?category=Uncategorized&from=2026-10-01&to=2026-10-31`]);
    await waitFor(() => expect(page.current.filters).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-10-31' }));
  });

  it('does the same when the categories cannot be loaded', async () => {
    vi.mocked(categoriesApi.list).mockRejectedValue(new Error('offline'));
    const page = open([`${PAGE}?category=Dining`]);
    await waitFor(() => expect(page.current.filters).toEqual({}));
  });

  it('does not wait for the categories when the link names none', () => {
    vi.mocked(categoriesApi.list).mockReturnValue(new Promise(() => {}));
    expect(open([`${PAGE}?categoryId=${ID}`]).current.filters).toEqual({ categoryId: ID });
  });

  it('keeps the same filters object while the address stays the same', () => {
    const page = open([`${PAGE}?type=INCOME`]);
    const first = page.current.filters;
    act(() => page.current.setFilter({ sortOpen: true }));
    expect(page.current.filters).toEqual(first);
  });
});
