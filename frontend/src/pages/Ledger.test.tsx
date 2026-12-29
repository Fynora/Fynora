import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountsApi, categoriesApi, onboardingApi, peopleApi, reportsApi, transactionsApi, type TransactionFilters, type TransactionSummary,
} from '../api/endpoints';
import { mockMatchMedia } from '../test/mockMatchMedia';
import type { Transaction } from '../types';
import Ledger from './Ledger';

// The parts have tests of their own (components/transactions). Here: what the page asks for from each address,
// and that the parts work together.
vi.mock('../api/endpoints', () => ({
  transactionsApi: {
    search: vi.fn(), summary: vi.fn(), quickSort: vi.fn(), explanation: vi.fn(), source: vi.fn(), update: vi.fn(), updateCategory: vi.fn(), undoCategory: vi.fn(),
    remove: vi.fn(), similar: vi.fn(),
  },
  categoriesApi: { list: vi.fn(), options: vi.fn() },
  accountsApi: { list: vi.fn() },
  onboardingApi: { getChecklist: vi.fn(), completeChecklistItem: vi.fn() },
  peopleApi: { personOf: vi.fn(), spendingAdjustments: vi.fn(), person: vi.fn(), suggestions: vi.fn() },
  reportsApi: { forMonth: vi.fn() },
  inflowApi: { countsAs: vi.fn(), kinds: vi.fn() },
  insightsApi: { acknowledge: vi.fn() },
}));
vi.mock('../components/QuickSortCard', () => ({ QuickSortCard: () => <div data-testid="quick-sort" /> }));

const PAGE = '/app/transactions';
const FOOD = '00000000-0000-4000-8000-000000000001';
const TRAVEL = '00000000-0000-4000-8000-000000000003';
const ROW = '00000000-0000-4000-8000-000000000002';
const txn = (more: Partial<Transaction> = {}) => ({
  id: 't1', accountId: 'a1', categoryId: FOOD, categoryName: 'Food & Dining', date: '2026-10-05', description: 'SAMPLE SHOP', merchant: 'sample shop', amount: 450, type: 'EXPENSE',
  reconciliationStatus: 'OK', needsCategoryReview: false, pendingBankCorrection: false, recurring: false, counterpartyType: 'UNKNOWN', international: false, foreignCurrency: null,
  foreignAmount: null, logoDomain: null, tags: [], notes: null, version: 1, ...more,
}) as Transaction;
const totals = (more: Partial<TransactionSummary> = {}): TransactionSummary => ({
  spending: 450, received: 0, count: 1, friendBills: 0, notCounted: { count: 0, waiting: 0 }, categories: [{ categoryId: FOOD, spending: 450, count: 1 }],
  buckets: [{ period: '2026-10', spending: 450, received: 0, count: 1, categories: [{ categoryId: FOOD, spending: 450, count: 1 }] }], ...more,
}) as TransactionSummary;
const pageOf = (content: Transaction[]) => ({ content, page: 0, size: 40, totalElements: content.length, totalPages: 1 });
const asked = () => vi.mocked(transactionsApi.search).mock.calls.map((c) => c[0] as TransactionFilters);
const last = () => asked()[asked().length - 1];

function Around() {
  const at = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="at">{at.pathname + at.search}</p>
      <button type="button" onClick={() => void navigate(-1)}>browser back</button>
      <button type="button" onClick={() => void navigate(`${PAGE}?payee=${ROW}`, { state: { payee: 'SAMPLE NAME' } })}>see all</button>
      <button type="button" onClick={() => void navigate(PAGE)}>sidebar</button>
    </>
  );
}
type Entry = string | { pathname: string; search?: string; state?: unknown };
function show(entry: Entry = PAGE) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><Around /><Ledger /></MemoryRouter></QueryClientProvider>);
  return { user: userEvent.setup(), client, ...view };
}
const press = (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) => user.click(screen.getByRole('button', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const row = () => screen.findByRole('button', { name: 'Sample Shop, ₹450 paid' });

beforeEach(() => {
  vi.resetAllMocks();
  mockMatchMedia({ '(min-width: 1180px)': true });
  vi.mocked(transactionsApi.search).mockResolvedValue(pageOf([txn()]));
  vi.mocked(transactionsApi.summary).mockResolvedValue(totals());
  vi.mocked(transactionsApi.quickSort).mockResolvedValue({ questions: [], waitingTotal: 0, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] } } as never);
  vi.mocked(transactionsApi.explanation).mockResolvedValue({ decisionSource: 'RULE', summary: 'A rule.', evidence: [] });
  vi.mocked(transactionsApi.source).mockResolvedValue({ available: false, statementDeleted: false, sourceLabel: 'MANUAL' });
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 0, keptByUser: 0 });
  vi.mocked(categoriesApi.list).mockResolvedValue([
    { id: FOOD, name: 'Food & Dining', icon: 'utensils', color: 'orange', isSystem: true }, { id: TRAVEL, name: 'Travel', icon: 'plane', color: 'blue', isSystem: true }]);
  vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] });
  vi.mocked(accountsApi.list).mockResolvedValue([{ id: 'a1', name: 'Sample Savings', bank: { shortName: 'B' }, lastStatementPeriodEnd: '2026-10-31' }] as never);
  vi.mocked(onboardingApi.getChecklist).mockResolvedValue({ items: [], completedCount: 0, totalCount: 6 });
  vi.mocked(onboardingApi.completeChecklistItem).mockResolvedValue(undefined as never);
  vi.mocked(peopleApi.personOf).mockRejectedValue(new Error('404'));
  vi.mocked(peopleApi.spendingAdjustments).mockResolvedValue({ notSpending: [], sharedByBill: {} } as never);
  vi.mocked(peopleApi.suggestions).mockResolvedValue({ items: [], expected: [] } as never);
  vi.mocked(reportsApi.forMonth).mockRejectedValue(new Error('404'));
});

describe('a link that names a category, before the categories are known', () => {
  it("does not show everyone's totals as that category's", async () => {
    vi.mocked(categoriesApi.list).mockReturnValue(new Promise(() => {}));
    vi.mocked(transactionsApi.summary).mockResolvedValue(totals({ spending: 98765 }));
    show(`${PAGE}?category=Food%20%26%20Dining`);
    // Asked for the list of months, and it is the same request as the totals of everything.
    await waitFor(() => expect(transactionsApi.summary).toHaveBeenCalled());
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(screen.queryByText('₹98,765')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Totals' })).toHaveAttribute('aria-busy', 'true');
  });
});

describe('every way in opens the right list, and asks for nothing else first', () => {
  it.each([
    ['nothing: all dates', '', {}],
    ['a search', '?q=swiggy', { keyword: 'swiggy' }],
    ['dates', '?from=2026-09-01&to=2026-09-30', { dateFrom: '2026-09-01', dateTo: '2026-09-30' }],
    ['one day', '?from=2026-09-14&to=2026-09-14', { dateFrom: '2026-09-14', dateTo: '2026-09-14' }],
    ['a category by name, with dates', '?category=Food%20%26%20Dining&from=2026-09-01&to=2026-09-30', { categoryId: FOOD, dateFrom: '2026-09-01', dateTo: '2026-09-30' }],
    ['a category by id, with dates', `?categoryId=${FOOD}&from=2026-11-01&to=2026-11-30`, { categoryId: FOOD, dateFrom: '2026-11-01', dateTo: '2026-11-30' }],
    ['a payee', `?payee=${ROW}`, { payeeOf: ROW }],
    ['a person', `?person=${ROW}`, { personOf: ROW }],
    ['Quick sort', '?sort=1', {}],
    ['a category name that matches none', '?category=Uncategorized&from=2026-09-01&to=2026-09-30', { dateFrom: '2026-09-01', dateTo: '2026-09-30' }],
    ['dates and an id that are neither', '?from=2026-02-31&to=nonsense&categoryId=Food', {}],
  ])('%s', async (_, search, filters) => {
    show(PAGE + search);
    await row();
    const { page: _page, size: _size, sortField: _field, sortDir: _dir, after: _after, ...sent } = asked()[0];
    expect(JSON.parse(JSON.stringify(sent))).toEqual(filters);
    expect(asked()).toHaveLength(1);
    // The totals are of the same payments.
    expect(vi.mocked(transactionsApi.summary).mock.calls.map((c) => c[0])).toContainEqual(filters);
  });

  it('waits for the categories when a link names one, and shows no payments meanwhile', async () => {
    let arrive!: (v: never) => void;
    vi.mocked(categoriesApi.list).mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    show(`${PAGE}?category=Food%20%26%20Dining&from=2026-09-01&to=2026-09-30`);
    await waitFor(() => expect(categoriesApi.list).toHaveBeenCalled());
    expect(transactionsApi.search).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Payments' })).toHaveAttribute('aria-busy', 'true');
    await act(async () => arrive([{ id: FOOD, name: 'Food & Dining', icon: 'tag', color: 'blue' }] as never));
    await row();
    expect(asked().every((f) => f.categoryId === FOOD)).toBe(true);
  });
});

describe('the title', () => {
  const from = (kind: 'payee' | 'person', state?: unknown) => ({ pathname: PAGE, search: `?${kind}=${ROW}`, state });
  it.each([
    ['everything', PAGE, 'Transactions'],
    ['a search', `${PAGE}?q=tea`, 'Search results for “tea”'],
    ['a payee paid', from('payee', { payee: 'SAMPLE NAME' }), 'Payments to SAMPLE NAME'],
    ['a payee paying', from('payee', { payee: 'SAMPLE NAME', incoming: true }), 'Payments from SAMPLE NAME'],
    ['a person', from('person', { payee: 'SAMPLE NAME' }), 'Payments with SAMPLE NAME'],
    ['a payee with no name in the link', from('payee'), "One payee's payments"],
    ['a person with no name in the link', from('person'), "One person's payments"],
  ])('for %s', async (_, entry, words) => {
    show(entry);
    await row();
    expect(title()).toBe(words);
  });

  it('is what the person is called now, over the name in the link', async () => {
    vi.mocked(peopleApi.personOf).mockResolvedValue({ personKey: 'k', label: 'New Name' });
    show(from('person', { payee: 'SAMPLE NAME' }));
    await waitFor(() => expect(title()).toBe('Payments with New Name'));
    expect(peopleApi.personOf).toHaveBeenCalledWith(ROW);
  });

  it('asks for no name when the link had none, or for everyone', async () => {
    show(from('payee'));
    await row();
    show();
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(peopleApi.personOf).not.toHaveBeenCalled();
  });

  it.each(["Show everyone's payments", 'Clear filters', 'sidebar'])('%s leaves the person, and Back returns to them', async (name) => {
    const { user } = show(from('person', { payee: 'SAMPLE NAME' }));
    await row();
    await press(user, name);
    await waitFor(() => expect(title()).toBe('Transactions'));
    expect(screen.getByTestId('at').textContent).toBe(PAGE);
    expect(last().personOf).toBeUndefined();
    await press(user, 'browser back');
    await waitFor(() => expect(title()).toBe('Payments with SAMPLE NAME'));
  });

  it('a "See all" pressed on the page drops the search and filters that were on', async () => {
    const { user } = show(`${PAGE}?q=tea&type=INCOME&person=${ROW}`);
    await row();
    await press(user, 'see all');
    await waitFor(() => expect(title()).toBe('Payments to SAMPLE NAME'));
    expect(JSON.parse(JSON.stringify(last()))).toMatchObject({ payeeOf: ROW });
    for (const key of ['keyword', 'type', 'personOf'] as const) expect(last()[key]).toBeUndefined();
  });
});

describe('where the page is scrolled to', () => {
  const scrolled = vi.fn();
  beforeEach(() => { vi.stubGlobal('scrollTo', scrolled); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("goes to the top for a payee's payments, not for a filter or for Back", async () => {
    const { user } = show();
    await row();
    await press(user, 'Money out');
    await waitFor(() => expect(last().type).toBe('EXPENSE'));
    expect(scrolled).not.toHaveBeenCalled();
    await press(user, 'see all');
    await waitFor(() => expect(title()).toBe('Payments to SAMPLE NAME'));
    expect(scrolled).toHaveBeenCalledExactlyOnceWith(0, 0);
    await press(user, 'browser back');
    await waitFor(() => expect(title()).toBe('Transactions'));
    expect(scrolled).toHaveBeenCalledOnce();
  });
});

describe('Quick sort', () => {
  const waiting = (questions: number, rest = 0) => vi.mocked(transactionsApi.quickSort).mockResolvedValue({
    questions: Array.from({ length: questions }, (_, i) => ({ id: `q${i}` })), waitingTotal: 10, rest: { questions: rest, payments: 0, amount: 0, transactionIds: [] } } as never);

  it('counts every payee waiting without recording a batch shown, and opens by its button and by address', async () => {
    waiting(2, 3);
    const { user } = show();
    await user.click(await screen.findByRole('button', { name: '5 payees to check, Quick sort' }));
    expect(screen.getByTestId('quick-sort')).toBeInTheDocument();
    expect(screen.getByTestId('at')).toHaveTextContent('?sort=1');
    expect(transactionsApi.quickSort).toHaveBeenCalledWith(true);
    await press(user, 'Close Quick sort');
    expect(screen.queryByTestId('quick-sort')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Quick sort/ })).toHaveFocus();
  });

  it("asks about no one else on one person's payments", async () => {
    waiting(2);
    show(`${PAGE}?person=${ROW}&sort=1`);
    await row();
    expect(screen.queryByTestId('quick-sort')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quick sort/ })).not.toBeInTheDocument();
    expect(transactionsApi.quickSort).not.toHaveBeenCalled();
  });
});

describe('the parts together', () => {
  it('goes from a month to a day and back up, by the page and by the browser', async () => {
    vi.mocked(transactionsApi.summary).mockImplementation(async (_f, by) => (by === 'day' ? totals({ buckets: [{ ...totals().buckets[0], period: '2026-10-05' }] }) : totals()));
    const { user } = show();
    await user.click(await screen.findByRole('button', { name: /^October 2026/ }));
    expect(screen.getByTestId('at')).toHaveTextContent('?from=2026-10-01&to=2026-10-31');
    await user.click(await screen.findByRole('button', { name: /^5 October/ }));
    expect(screen.getByTestId('at')).toHaveTextContent('?from=2026-10-05&to=2026-10-05');
    await press(user, 'Back to October 2026');
    expect(screen.getByTestId('at')).toHaveTextContent('?from=2026-10-01&to=2026-10-31');
    await press(user, 'Back to All dates');
    expect(screen.getByTestId('at').textContent).toBe(PAGE);
    for (const at of ['2026-10-31', '2026-10-05', '2026-10-31']) {
      await press(user, 'browser back');
      expect(screen.getByTestId('at')).toHaveTextContent(`to=${at}`);
    }
  });

  it('offers categories counted without the category that is on', async () => {
    vi.mocked(transactionsApi.summary).mockImplementation(async (f) => (f.categoryId ? totals() : totals({
      categories: [{ categoryId: FOOD, spending: 450, count: 1 }, { categoryId: TRAVEL, spending: 20, count: 6 }] as never })));
    const { user } = show(`${PAGE}?categoryId=${FOOD}&type=EXPENSE`);
    await row();
    await press(user, 'Category: Food & Dining');
    await user.click(await screen.findByRole('button', { name: 'Travel, 6 payments' }));
    await waitFor(() => expect(last()).toMatchObject({ categoryId: TRAVEL, type: 'EXPENSE' }));
  });

  it('keeps the list and says so when the totals cannot be had', async () => {
    vi.mocked(transactionsApi.summary).mockRejectedValue(new Error('404'));
    const { user } = show();
    await row();
    expect(await screen.findByText("Couldn't load the totals.", { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.queryByText('₹0')).not.toBeInTheDocument();
    vi.mocked(transactionsApi.summary).mockResolvedValue(totals());
    await press(user, 'Try again.');
    expect(await screen.findByText('₹450', { selector: 'dd' })).toBeInTheDocument();
  });

  it("says what a category's month counts besides its payments: the person's part of bills friends paid", async () => {
    vi.mocked(reportsApi.forMonth).mockResolvedValue({ withPeople: { friendBills: { items: [{ categoryId: FOOD, amount: 120.5 }, { categoryId: TRAVEL, amount: 9 }] } } } as never);
    show(`${PAGE}?category=Food%20%26%20Dining&from=2026-09-01&to=2026-09-30`);
    expect(await screen.findByText('Also counts ₹120.50, your part of bills friends paid.')).toBeInTheDocument();
    expect(reportsApi.forMonth).toHaveBeenCalledWith('2026-09');
  });

  it('has no card and no filters for someone with no payments yet', async () => {
    vi.mocked(transactionsApi.search).mockResolvedValue(pageOf([]));
    vi.mocked(transactionsApi.summary).mockResolvedValue(totals({ spending: 0, count: 0, categories: [], buckets: [] }));
    show();
    expect(await screen.findByRole('heading', { name: 'No payments yet' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Totals' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Filters' })).not.toBeInTheDocument();
  });

  it('changes a category from the list, says so, and undoes it', async () => {
    vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 2, keptByUser: 0 });
    vi.mocked(transactionsApi.updateCategory).mockResolvedValue(txn());
    vi.mocked(transactionsApi.undoCategory).mockResolvedValue(txn());
    const { user } = show();
    await user.click(await screen.findByRole('button', { name: 'Category: Food & Dining. Change' }));
    await user.click(await screen.findByRole('option', { name: 'Travel' }));
    await user.click(await screen.findByRole('button', { name: 'Only this one' }));
    expect(await screen.findByText('Saved. Only this payment is now Travel.')).toBeInTheDocument();
    const before = asked().length;
    await press(user, 'Undo');
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
    await waitFor(() => expect(asked().length).toBeGreaterThan(before));
  });

  it('confirms a category from the details, and takes the question away', async () => {
    vi.mocked(transactionsApi.search).mockResolvedValue(pageOf([txn({ needsCategoryReview: true })]));
    vi.mocked(transactionsApi.updateCategory).mockImplementation(async () => {
      vi.mocked(transactionsApi.search).mockResolvedValue(pageOf([txn({ version: 2 })]));
      return txn({ version: 2 });
    });
    const { user } = show();
    await user.click(await row());
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(transactionsApi.updateCategory).toHaveBeenCalledWith('t1', 'Food & Dining', 'SIMILAR'));
    await waitFor(() => expect(screen.queryByText(/right for this payment/)).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'Payment details' })).toBeInTheDocument();
  });

  it('keeps an answered payment open, and right, after it has left the list', async () => {
    vi.mocked(transactionsApi.search).mockImplementation(async (f) => (f.needsReview ? pageOf(vi.mocked(transactionsApi.updateCategory).mock.calls.length ? [] : [txn({ needsCategoryReview: true })])
      : pageOf([txn({ version: 2 })])));
    vi.mocked(transactionsApi.updateCategory).mockResolvedValue(txn({ version: 2 }));
    const { user } = show(`${PAGE}?review=1`);
    await user.click(await row());
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    expect(await screen.findByText('No payments match these filters')).toBeInTheDocument();
    const details = screen.getByRole('region', { name: 'Payment details' });
    await waitFor(() => expect(within(details).queryByText(/right for this payment/)).not.toBeInTheDocument());
    await waitFor(() => expect(within(details).getByRole('heading', { level: 2 })).toHaveFocus());
  });

  it('reads every figure again after a payment is deleted', async () => {
    vi.mocked(transactionsApi.remove).mockResolvedValue({} as never);
    const { user, client } = show();
    const again = vi.spyOn(client, 'invalidateQueries');
    await user.click(await row());
    await press(user, 'Delete');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(transactionsApi.remove).toHaveBeenCalledWith('t1'));
    // Nothing more is asked about the one that is gone.
    expect(transactionsApi.explanation).toHaveBeenCalledOnce();
    expect(transactionsApi.source).toHaveBeenCalledOnce();
    await waitFor(() => expect(again.mock.calls.map((c) => c[0]?.queryKey?.[0])).toEqual(expect.arrayContaining([
      'transactions', 'dashboard-summary', 'accounts', 'recent-transactions', 'budgets', 'goals', 'insights', 'ai-insights', 'report', 'report-months', 'recurring', 'people'])));
  });

  it('opens the details over the list on a narrower screen', async () => {
    mockMatchMedia({ '(min-width: 1180px)': false });
    const { user } = show();
    await user.click(await row());
    expect(screen.getByRole('dialog', { name: 'Payment details' })).toBeInTheDocument();
    await press(user, 'Close');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await row()).toHaveFocus();
  });
});

describe('"Review transactions" in getting started', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });
  const started = (completed: boolean) => vi.mocked(onboardingApi.getChecklist).mockResolvedValue({ items: [{ key: 'REVIEW_TRANSACTIONS', completed }], completedCount: 0, totalCount: 6 });

  it('is done after a moment on the page, once', async () => {
    started(false);
    show();
    await act(() => vi.advanceTimersByTimeAsync(1400));
    expect(onboardingApi.completeChecklistItem).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(onboardingApi.completeChecklistItem).toHaveBeenCalledExactlyOnceWith('REVIEW_TRANSACTIONS');
  });
  it('is left alone when it is done already', async () => {
    started(true);
    show();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(onboardingApi.completeChecklistItem).not.toHaveBeenCalled();
  });
});
