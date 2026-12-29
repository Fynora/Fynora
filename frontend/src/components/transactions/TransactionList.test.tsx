import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { peopleApi, transactionsApi, type CategoryOption, type SummaryBucket, type TransactionFilters, type TransactionSummary } from '../../api/endpoints';
import { filtersOf, type LedgerView } from '../../lib/ledgerAddress';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Account, Transaction } from '../../types';
import { TransactionList } from './TransactionList';
import { useTransactionPages } from './useTransactionPages';

vi.mock('../../api/endpoints', () => ({ transactionsApi: { search: vi.fn(), summary: vi.fn() }, peopleApi: { spendingAdjustments: vi.fn() } }));
vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

let all: Transaction[] = [];
const row = (id: string, more: Partial<Transaction> = {}): Transaction => ({
  id, accountId: 'a1', categoryId: 'c1', categoryName: 'Food', date: '2026-12-25', description: `Shop ${id}`, merchant: `shop ${id}`, amount: 379.4,
  type: 'EXPENSE', reconciliationStatus: 'OK', needsCategoryReview: false, pendingBankCorrection: false, recurring: false, counterpartyType: 'BUSINESS',
  international: false, logoDomain: null, tags: [], notes: null, ...more,
}) as Transaction;
const bucket = (period: string, spending: number, received = 0): SummaryBucket => ({ period, spending, received, count: 1, categories: [] });
const totals = (buckets: SummaryBucket[]) => ({ count: 0, spending: 0, received: 0, categories: [], buckets, notCounted: { count: 0, waiting: 0, waitingCount: 0 }, friendBills: 0 }) as TransactionSummary;

/** The server's rule: the rows after the named one, and how many of those there are. */
const serve = (f: TransactionFilters) => {
  const rest = f.after ? all.slice(all.findIndex((t) => t.id === f.after) + 1) : all;
  return Promise.resolve({ content: rest.slice(0, f.size), page: 0, size: f.size!, totalElements: rest.length, totalPages: 1 });
};
const accounts = [{ id: 'a1', name: 'Sample Savings', bank: { shortName: 'Bank' }, lastStatementPeriodEnd: '2026-12-26' }] as Account[];
const categories = [{ id: 'c1', name: 'Food', icon: 'utensils', color: 'orange', isSystem: true }] as CategoryOption[];
const onOpen = vi.fn(); const onCategory = vi.fn(); const onClearSearch = vi.fn(); const onShowEverything = vi.fn();

function List({ view, hasAny = true, selectedId = null }: { view: LedgerView; hasAny?: boolean; selectedId?: string | null }) {
  const filters = filtersOf(view);
  const list = useTransactionPages(filters);
  return (
    <TransactionList
      list={list} view={view} filters={filters} accounts={accounts} categories={categories} selectedId={selectedId} hasAny={hasAny}
      onOpen={onOpen} onCategory={onCategory} onClearSearch={onClearSearch} onShowEverything={onShowEverything}
    />
  );
}
const ALL: LedgerView = { period: { kind: 'all' }, sortOpen: false };
function show(view: LedgerView = ALL, more: { hasAny?: boolean; selectedId?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  const tree = (v: LedgerView) => <QueryClientProvider client={client}><MemoryRouter><List view={v} {...more} /></MemoryRouter></QueryClientProvider>;
  const { rerender } = render(tree(view));
  return { client, change: (v: LedgerView) => rerender(tree(v)) };
}
const rows = () => screen.queryAllByRole('listitem');
const titled = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name},`) });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-29T10:00:00'), toFake: ['Date'] });
  all = [row('1')];
  vi.mocked(transactionsApi.search).mockReset().mockImplementation(serve);
  vi.mocked(transactionsApi.summary).mockReset().mockResolvedValue(totals([]));
  vi.mocked(peopleApi.spendingAdjustments).mockReset().mockResolvedValue({ notSpending: [], sharedByBill: {} } as never);
  for (const f of [onOpen, onCategory, onClearSearch, onShowEverything]) f.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('the days', () => {
  it('names each day with what was spent, and what came in only when something did', async () => {
    all = [row('1'), row('2', { date: '2026-12-24' }), row('3', { date: '2025-12-24' }), row('4', { date: '2025-12-23' })];
    vi.mocked(transactionsApi.summary).mockResolvedValue(totals([bucket('2025-12-23', 0), bucket('2025-12-24', 0, 50), bucket('2026-12-24', 40), bucket('2026-12-25', 379, 92000)]));
    show();
    const group = await screen.findByRole('region', { name: 'Friday, 25 December' });
    expect(await within(group).findByText('₹379 spent, ₹92,000 received')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Thursday, 24 December' })).getByText('₹40 spent')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Wednesday, 24 December 2025' })).getByText('₹50 received')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Tuesday, 23 December 2025' })).queryByText(/spent/)).not.toBeInTheDocument();
    expect(transactionsApi.summary).toHaveBeenCalledExactlyOnceWith({ dateFrom: '2025-12-23', dateTo: '2026-12-25' }, 'day');
  });

  it('asks for the whole month inside one, as the bars do', async () => {
    show({ period: { kind: 'day', day: '2026-12-25' }, sortOpen: false, type: 'EXPENSE' });
    await titled('Shop 1');
    expect(transactionsApi.summary).toHaveBeenCalledExactlyOnceWith({ dateFrom: '2026-12-01', dateTo: '2026-12-31', type: 'EXPENSE' }, 'day');
  });

  it('leaves the words out when the totals fail, and never shows zero', async () => {
    vi.mocked(transactionsApi.summary).mockRejectedValue(new Error('older server'));
    show();
    await titled('Shop 1');
    expect(screen.queryByText(/spent/)).not.toBeInTheDocument();
  });
});

describe('more payments', () => {
  beforeEach(() => { all = Array.from({ length: 90 }, (_, i) => row(String(i + 1))); });

  it('continues after the last row, under the same day, and moves focus to the first new one', async () => {
    show();
    await titled('Shop 1');
    expect(rows()).toHaveLength(40);
    expect(vi.mocked(transactionsApi.search).mock.calls[0][0]).toMatchObject({ size: 40, sortField: 'date', sortDir: 'desc' });
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(rows()).toHaveLength(80));
    expect(vi.mocked(transactionsApi.search).mock.lastCall![0]).toMatchObject({ after: '40' });
    expect(await titled('Shop 41')).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(rows()).toHaveLength(90));
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('keeps its length after a payment is deleted, with none repeated or missing', async () => {
    all = all.slice(0, 80);
    const { client } = show();
    await titled('Shop 1');
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(rows()).toHaveLength(80));
    all = all.filter((t) => t.id !== '7');
    await act(() => client.invalidateQueries({ queryKey: ['transactions'] }));
    await waitFor(() => expect(rows()).toHaveLength(79));
    const names = rows().map((r) => within(r).getAllByRole('button')[0].getAttribute('aria-label'));
    expect(new Set(names).size).toBe(79);
    expect(names).toEqual(all.map((t) => expect.stringContaining(`Shop ${t.id},`)));
  });

  it('keeps the rows it has when more cannot be loaded, and tries again', async () => {
    show();
    await titled('Shop 1');
    vi.mocked(transactionsApi.search).mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText("Couldn't load more payments.")).toBeInTheDocument();
    expect(rows()).toHaveLength(40);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(80));
  });
});

describe('a row', () => {
  it.each([
    ['Check category', { needsCategoryReview: true }], ['Transfer', { reconciliationStatus: 'TRANSFER' }], ['Duplicate', { reconciliationStatus: 'DUPLICATE' }],
    ['Refund', { reconciliationStatus: 'REFUND' }], ['Reversed', { reconciliationStatus: 'REVERSAL' }], ['Investment', { reconciliationStatus: 'INVESTMENT_TRANSFER' }],
    ['Replaced', { reconciliationStatus: 'SUPERSEDED' }], ['International', { international: true }], ['EMI instalment', { cardInstalment: true }],
    ['Bank correction', { pendingBankCorrection: true }],
  ] as [string, Partial<Transaction>][])('says %s', async (word, part) => {
    all = [row('1', part)];
    show();
    await titled('Shop 1');
    expect(screen.getByText(word)).toBeInTheDocument();
  });

  it('says nothing more about an ordinary payment', async () => {
    all = [row('1', { categoryManuallySet: true, recurring: true })];
    show();
    await titled('Shop 1');
    expect(rows()[0].querySelectorAll('.tx-word')).toHaveLength(0);
  });

  it('is red with a minus going out, and green with a plus coming in', async () => {
    all = [row('1'), row('2', { type: 'INCOME', amount: 92000 })];
    show();
    await titled('Shop 1');
    expect(screen.getByText('-₹379')).toHaveClass('text-danger');
    expect(screen.getByText('+₹92,000')).toHaveClass('text-success');
    expect(screen.getByRole('button', { name: 'Shop 2, ₹92,000 received' })).toBeInTheDocument();
  });

  it("shows the person's share of a shared bill", async () => {
    all = [row('1', { amount: 3000 })];
    vi.mocked(peopleApi.spendingAdjustments).mockResolvedValue({ notSpending: [], sharedByBill: { 1: 2000 } } as never);
    show();
    expect(await screen.findByText('Your share ₹1,000')).toBeInTheDocument();
  });

  it('shows the amount alone when the shares cannot be read', async () => {
    vi.mocked(peopleApi.spendingAdjustments).mockRejectedValue(new Error('offline'));
    show();
    await titled('Shop 1');
    expect(screen.queryByText(/Your share/)).not.toBeInTheDocument();
  });

  it('never asks for a logo for a person', async () => {
    all = [row('1', { counterpartyType: 'PERSON', logoDomain: 'example.com' }), row('2', { counterpartyType: 'BUSINESS' })];
    show();
    await titled('Shop 1');
    expect(document.querySelector('img')).toBeNull();
    expect(rows()[0].querySelector('.lucide-user-round')).not.toBeNull();
    expect(rows()[1].querySelector('.lucide-user-round')).toBeNull();
  });

  it('is one button for the details and one for the category, side by side', async () => {
    show(ALL, { selectedId: '1' });
    const open = await titled('Shop 1');
    const change = screen.getByRole('button', { name: 'Category: Food. Change' });
    expect(within(rows()[0]).getAllByRole('button')).toEqual([open, change]);
    expect(open.contains(change) || change.contains(open)).toBe(false);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(open);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(all[0], false);
    await userEvent.click(change);
    expect(onCategory).toHaveBeenCalledExactlyOnceWith(all[0], change);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(rows()[0]).toHaveTextContent('Sample Savings');
  });
});

describe('other states', () => {
  it('shows a skeleton only once loading takes a while', async () => {
    let answer: (v: never) => void = () => {};
    vi.mocked(transactionsApi.search).mockReturnValue(new Promise((r) => { answer = r; }));
    show();
    expect(screen.queryByText('Loading payments')).not.toBeInTheDocument();
    expect(await screen.findByText('Loading payments')).toBeInTheDocument();
    answer(await serve({ size: 40 }) as never);
    expect(await titled('Shop 1')).toBeInTheDocument();
  });

  it('keeps the old rows, dimmed, until the new ones arrive', async () => {
    const { change } = show();
    await titled('Shop 1');
    let answer: () => void = () => {};
    vi.mocked(transactionsApi.search).mockReturnValue(new Promise((r) => { answer = () => { r({ content: [row('9')], page: 0, size: 40, totalElements: 1, totalPages: 1 }); }; }));
    change({ ...ALL, type: 'EXPENSE' });
    expect(await titled('Shop 1')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Payments' })).toHaveAttribute('aria-busy', 'true');
    answer();
    expect(await titled('Shop 9')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Payments' })).toHaveAttribute('aria-busy', 'false');
  });

  it('says when the payments could not be loaded, and tries again', async () => {
    vi.mocked(transactionsApi.search).mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText("Couldn't load your payments")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await titled('Shop 1')).toBeInTheDocument();
  });

  it('offers to import when there is no payment at all', async () => {
    all = [];
    show(ALL, { hasAny: false });
    expect(await screen.findByText('No payments yet')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Import a statement' });
    expect(link).toHaveAttribute('href', '/app/import');
    fireEvent.click(link);
    expect(trackNavigation).toHaveBeenCalledExactlyOnceWith('import-statement', 'contextual');
  });

  it('says what was searched and where, and clears it', async () => {
    all = [];
    show({ ...ALL, q: 'tea', period: { kind: 'month', month: '2026-12' } });
    expect(await screen.findByText('Nothing found for “tea”')).toBeInTheDocument();
    expect(screen.getByText(/Looked at December 2026\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClearSearch).toHaveBeenCalled();
  });

  it('offers everything when the filters or the dates match nothing', async () => {
    all = [];
    const { change } = show({ ...ALL, type: 'INCOME' });
    expect(await screen.findByText('No payments match these filters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(onShowEverything).toHaveBeenCalled();
    change({ ...ALL, period: { kind: 'month', month: '2026-11' } });
    expect(await screen.findByText('No payments in November 2026')).toBeInTheDocument();
  });

  it('says when no statement reaches the dates', async () => {
    all = [];
    show({ ...ALL, period: { kind: 'month', month: '2027-01' } });
    expect(await screen.findByText('No statement for January 2027')).toBeInTheDocument();
    expect(screen.getByText(/The last one stops at 26 Dec 2026\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Import a statement' })).toBeInTheDocument();
  });
});
