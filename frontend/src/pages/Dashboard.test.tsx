import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Dashboard from './Dashboard';
import {
  accountsApi, budgetsApi, dashboardApi, goalsApi, importApi, importJobsApi, reportsApi, transactionsApi,
  type ImportJobProgress, type ImportSessionSummary,
} from '../api/endpoints';
import { ThemeProvider } from '../context/ThemeContext';
import { mockMatchMedia } from '../test/mockMatchMedia';
import { november, october, reachOf, flowOf } from '../test/moneyFlowData';
import type { DashboardSummary, MoneyFlow } from '../types';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ email: 'a@example.com', fullName: 'Asha Rao' }) }));
vi.mock('../api/endpoints', () => ({
  dashboardApi: { summary: vi.fn(), timeline: vi.fn().mockResolvedValue(null), momentum: vi.fn().mockResolvedValue(null) },
  statementRefreshApi: { overview: vi.fn().mockResolvedValue({ enabled: false, savePasswordAvailable: false, updatable: [], needsPassword: [] }) },
  accountsApi: { list: vi.fn(), update: vi.fn() },
  budgetsApi: { list: vi.fn() },
  goalsApi: { list: vi.fn() },
  importApi: { listSessions: vi.fn() },
  importJobsApi: { recent: vi.fn() },
  categoriesApi: { list: vi.fn().mockResolvedValue([]) },
  reportsApi: { availableMonths: vi.fn(), forMonth: vi.fn(), trend: vi.fn() },
  transactionsApi: {
    search: vi.fn(), confirmNotDuplicate: vi.fn(),
    quickSort: vi.fn().mockResolvedValue({ questions: [], waitingTotal: 0, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] } }),
  },
  onboardingApi: { getChecklist: vi.fn().mockResolvedValue({ items: [], completedCount: 6, totalCount: 6 }) },
  activationApi: { question: vi.fn().mockResolvedValue(null), answer: vi.fn() },
  exitSurveyApi: { current: vi.fn().mockResolvedValue(null), shown: vi.fn(), dismiss: vi.fn(), answer: vi.fn() },
}));

const ACCOUNT = { id: 'a1', name: 'HDFC Savings', accountType: 'SAVINGS', balance: 284650,
  bank: { id: 'hdfc', officialName: 'HDFC Bank', shortName: 'HDFC', colorHex: '#004c8f', initials: 'HD', logoPath: '/banks/hdfc.svg' }, accountNumberMasked: 'XX1234' };
const summary = (over: Partial<DashboardSummary> = {}) => ({
  netWorth: 358790, cardsWithUnknownAmountOwed: 0, monthlyIncome: 145000, monthlyExpense: 78554,
  reportingMonth: '2026-11', reportingMonthIsCurrent: false, moneyFlow: november, actions: [], notifications: [],
  healthScoreAvailable: false, healthScore: null, healthScoreTransactionCount: 4, healthScoreMinTransactions: 10,
  healthBreakdown: {}, healthBreakdownDetail: {}, expenseCategoryMovers: [], duplicateTransactionCount: 0, detectedDuplicates: [],
  limitedHistory: false, historyMonthCount: 6, limitedHistoryMonthFloor: 3, statementCount: 8, accountCount: 2, ...over,
}) as unknown as DashboardSummary;
const trendPoint = (month: string, flow: MoneyFlow) => ({
  month, income: flow.income, expense: flow.expense, complete: true, result: flow.result, reach: flow.reach.code, shown: flow.shown,
});

/** Where a click led, and with what. */
function Elsewhere() {
  const { pathname, state } = useLocation();
  return <p data-testid="elsewhere">{pathname} {JSON.stringify(state)}</p>;
}

let client: QueryClient;
function show(state?: unknown, withClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  client = withClient;
  return render(
    <QueryClientProvider client={client}><ThemeProvider>
      <MemoryRouter initialEntries={[{ pathname: '/app', state }]}>
        <Routes><Route path="/app" element={<Dashboard />} /><Route path="*" element={<Elsewhere />} /></Routes>
      </MemoryRouter>
    </ThemeProvider></QueryClientProvider>);
}
const sentence = () => screen.findByTestId('flow-sentence');

let restoreMatchMedia: () => void;
beforeEach(() => {
  localStorage.clear();
  restoreMatchMedia = mockMatchMedia({ '(prefers-reduced-motion: reduce)': true, '(min-width: 760px)': true });
  vi.mocked(dashboardApi.summary).mockReset().mockResolvedValue(summary());
  vi.mocked(accountsApi.list).mockReset().mockResolvedValue([ACCOUNT] as never);
  vi.mocked(budgetsApi.list).mockReset().mockResolvedValue([{ id: 'b', categoryName: 'Groceries', monthlyLimit: 5000, spentThisMonth: 5200 }] as never);
  vi.mocked(goalsApi.list).mockReset().mockResolvedValue([]);
  vi.mocked(importApi.listSessions).mockReset().mockResolvedValue([]);
  vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([]);
  vi.mocked(reportsApi.availableMonths).mockReset().mockResolvedValue(['2026-10', '2026-11']);
  vi.mocked(reportsApi.forMonth).mockReset().mockResolvedValue({ month: '2026-10', income: 100000, expense: 90000, moneyFlow: october } as never);
  vi.mocked(reportsApi.trend).mockReset().mockResolvedValue([trendPoint('2026-10', october), trendPoint('2026-11', november)] as never);
  vi.mocked(transactionsApi.search).mockReset().mockResolvedValue({ content: [], totalElements: 0 } as never);
});
afterEach(() => restoreMatchMedia());

describe('the dashboard', () => {
  it('answers for the newest month, and names it', async () => {
    show();
    expect(await sentence()).toHaveTextContent('You kept ₹66,446 of the ₹1,45,000 that came in.');
    expect(screen.getByRole('heading', { level: 1, name: 'Your money in November 2026' })).toBeInTheDocument();
    expect(screen.getByText('3 tracked accounts · Statements through 30 Nov')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Import statement' })).toHaveAttribute('href', '/app/import');
  });

  it('has no greeting, quote or emoji', async () => {
    const { container } = show();
    await sentence();
    expect(container.textContent).not.toMatch(/good (morning|afternoon|evening|night)|Asha|small steps|\p{Extended_Pictographic}/iu);
  });

  it('puts the month first, then where you stand today', async () => {
    show();
    await sentence();
    await screen.findByText('HDFC Savings');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      "November's transactions", 'Month by month', 'Where you stand today', 'Net worth',
      expect.stringMatching(/'s budgets, and goals$/), 'Needs you', 'Financial health',
    ]);
  });

  it('changes the hero, the payments and the bar with the month, and never the today part', async () => {
    show(undefined);
    await sentence();
    await screen.findByText('HDFC Savings');
    const today = () => screen.getByRole('region', { name: 'Where you stand today' }).textContent;
    const before = today();
    await userEvent.click(await screen.findByRole('button', { name: /^October 2026/ }));
    await waitFor(async () => expect(await sentence()).toHaveTextContent('You kept ₹10,000 of the ₹1,00,000 that came in.'));
    expect(screen.getByRole('heading', { name: "October's transactions" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Your money in October 2026' })).toBeInTheDocument();
    expect(today()).toBe(before);
    expect(accountsApi.list).toHaveBeenCalledTimes(1);
  });

  it('lets go of the chosen part when the month changes', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: /^Rent, ₹32,000/ }));
    expect(screen.getByRole('link', { name: 'See payments' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /^October 2026/ }));
    await waitFor(async () => expect(await sentence()).toHaveTextContent('₹10,000'));
    expect(screen.queryByRole('link', { name: 'See payments' })).toBeNull();
  });

  it('opens where Back came from: the same month and the same part', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    show({ dashboardPlace: { month: '2026-10', part: october.categories[0].id, y: 240 } });
    await waitFor(async () => expect(await sentence()).toHaveTextContent('₹10,000'));
    expect(screen.getByRole('link', { name: 'See payments' })).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledWith(0, 240);
    scrollTo.mockRestore();
  });

  it('jumps to what needs you, and to today', async () => {
    vi.mocked(dashboardApi.summary).mockResolvedValue(summary({
      actions: [{ kind: 'PAYMENTS_TO_SORT', count: 5, name: null, date: null, amount: null, targetId: null }],
    }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: '1 needs you' }));
    expect(screen.getByRole('heading', { name: 'Needs you' }).closest('section')).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: "Today's position" }));
    expect(screen.getByRole('region', { name: 'Where you stand today' })).toHaveFocus();
  });

  it('explains each month with its own changes, and says nothing where the server gives none', async () => {
    vi.mocked(dashboardApi.summary).mockResolvedValue(summary({
      expenseCategoryMovers: [{ category: 'Dining', currentAmount: 9640, priorAmount: 5000, pctChange: 92.8 }] as never,
    }));
    show();
    expect(await screen.findByRole('button', { name: 'Why expenses changed' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /^October 2026/ }));
    await waitFor(async () => expect(await sentence()).toHaveTextContent('₹10,000'));
    expect(screen.queryByRole('button', { name: 'Why expenses changed' })).toBeNull();
  });

  it('explains an earlier month too', async () => {
    vi.mocked(reportsApi.forMonth).mockResolvedValue({
      income: 100000, expense: 110000, moneyFlow: october,
      expenseCategoryMovers: [{ category: 'Travel', currentAmount: 21000, priorAmount: 3500, pctChange: 500 }],
    } as never);
    show();
    await sentence();
    expect(screen.queryByRole('button', { name: 'Why expenses changed' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: /^October 2026/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Why expenses changed' }));
    expect(screen.getByText('Compared with September: Travel ₹17,500 more.')).toBeInTheDocument();
  });

  it('gives plain income and expenses, with no sentence, when the server sends no money flow', async () => {
    vi.mocked(dashboardApi.summary).mockResolvedValue(summary({ moneyFlow: undefined }));
    show();
    expect(await screen.findByText('₹1,45,000')).toBeInTheDocument();
    expect(screen.getByText('₹78,554')).toBeInTheDocument();
    expect(screen.queryByTestId('flow-sentence')).toBeNull();
    expect(document.querySelector('.flow-bar')).toBeNull();
  });

  it('says it is the newest month when nothing tells how far the statements reach', async () => {
    const flow = flowOf({ ...november, reach: reachOf({ code: 'UNKNOWN', trackedAccounts: 0, through: null }) });
    vi.mocked(dashboardApi.summary).mockResolvedValue(summary({ moneyFlow: flow }));
    show();
    await sentence();
    expect(screen.getByText('Your newest month with payments')).toBeInTheDocument();
  });

  it('tells someone with little history, and nobody else', async () => {
    show();
    await sentence();
    expect(screen.queryByText('Based on a short history')).toBeNull();
    vi.mocked(dashboardApi.summary).mockResolvedValue(summary({ limitedHistory: true, historyMonthCount: 1, statementCount: 1, accountCount: 1 }));
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    expect(await screen.findByText('Based on a short history')).toBeVisible();
  });
});

describe('a new account', () => {
  const empty = summary({
    reportingMonth: null, statementCount: 0, reportingMonthIsCurrent: true, moneyFlow: null, netWorth: 0, monthlyIncome: 0, monthlyExpense: 0, limitedHistory: true, historyMonthCount: 0,
  });
  beforeEach(() => {
    vi.mocked(dashboardApi.summary).mockResolvedValue(empty);
    vi.mocked(reportsApi.availableMonths).mockResolvedValue([]);
  });

  const job = (over: Partial<ImportJobProgress>): ImportJobProgress => ({
    jobId: 'j1', fileName: 'november.pdf', status: 'PARSING', userStatus: 'PROCESSING', rowsTotal: null, rowsProcessed: 0,
    createdAt: new Date().toISOString(), startedAt: null, finishedAt: null, importSessionId: null, error: null, correlationId: null, ...over,
  });
  const review = (over: Partial<ImportSessionSummary> = {}): ImportSessionSummary => ({
    id: 's1', fileName: 'november.pdf', rowCount: 48, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), ...over,
  });

  it('is asked for a statement, and shown an example that says it is one', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([]);
    show();
    expect(await screen.findByText('See where your money went last month')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Your money' })).toBeInTheDocument();
    expect(screen.getByText('No statements yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Import statement' })).toHaveLength(1);
    const example = screen.getByRole('group', { name: 'Example month, not your money' });
    expect(within(example).getByText('Example month, not your money')).toBeVisible();
    expect(within(example).getByText('You kept ₹28,100 of the ₹85,000 that came in.')).toBeInTheDocument();
    expect(within(example).getByText('Kept ₹28,100')).toBeInTheDocument();
    // Every figure on the page is the example's, and none of them opens anything.
    expect(document.body.textContent!.split('₹').length).toBe(example.textContent!.split('₹').length);
    expect(within(example).queryByRole('link')).toBeNull();
    expect(screen.queryByText('Where you stand today')).toBeNull();
    expect(screen.queryByRole('button', { name: "Today's position" })).toBeNull();
    expect(screen.queryByText('Based on a short history')).toBeNull();
    expect(transactionsApi.search).not.toHaveBeenCalled();
    expect(reportsApi.trend).not.toHaveBeenCalled();
  });

  it('tells the share of a part of the example, and lets go of it', async () => {
    show();
    const rent = await screen.findByRole('button', { name: 'Rent, ₹22,000, 26% of what came in' });
    await userEvent.click(rent);
    expect(screen.getByText('Rent ₹22,000', { selector: 'b' }).parentElement).toHaveTextContent('Rent ₹22,000, 26% of what came in.');
    expect(rent).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: 'See payments' })).toBeNull();
    await userEvent.click(rent);
    expect(rent).toHaveAttribute('aria-pressed', 'false');
  });

  it('still sees where it stands once there is an account, without a score', async () => {
    show();
    expect(await screen.findByText('HDFC Savings')).toBeInTheDocument();
    expect(await screen.findByText('See where your money went last month')).toBeInTheDocument();
    expect(screen.queryByText('Financial health')).toBeNull();
  });

  it('goes straight into checking a statement that is ready', async () => {
    vi.mocked(importApi.listSessions).mockResolvedValue([review()]);
    show();
    expect(await screen.findByText('Your statement is ready to check')).toBeInTheDocument();
    expect(screen.getByText('No statements added yet')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /^Example/ })).toBeNull();
    const way = screen.getByRole('list', { name: 'Where your statement is' });
    expect(within(way).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Uploaded, done', 'Read, done', 'Checked by you', 'On your dashboard']);
    expect(within(way).getByText('Checked by you')).toHaveAttribute('aria-current', 'step');
    await userEvent.click(screen.getByRole('button', { name: 'Finish checking' }));
    expect(screen.getByTestId('elsewhere')).toHaveTextContent('/app/import {"kind":"resume","resumeSessionId":"s1"}');
  });

  it('opens the upload itself to add its password', async () => {
    vi.mocked(importJobsApi.recent).mockResolvedValue([job({
      status: 'HELD_FOR_REVIEW', lockedHold: { lockedWithoutPassword: true, canAddPassword: true, passwordNeededBy: null, reviewDueAt: null },
    })]);
    show();
    await userEvent.click(await screen.findByRole('link', { name: 'Add password' }));
    expect(screen.getByTestId('elsewhere')).toHaveTextContent('/app/imports/j1');
  });

  it('follows a statement being read until it is ready, and reads that out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(importJobsApi.recent).mockResolvedValue([job({})]);
      show();
      const title = await screen.findByText("We're reading your statement");
      expect(screen.getByRole('group', { name: "Example of what you'll see" })).toBeInTheDocument();
      const live = title.closest('[role="status"]')!;
      vi.mocked(importJobsApi.recent).mockResolvedValue([job({ status: 'COMPLETED', reviewState: 'OPEN', importSessionId: 's1', rowsTotal: 48 })]);
      vi.mocked(importApi.listSessions).mockResolvedValue([review({ bankName: 'HDFC Bank', periodStart: '2026-11-01', periodEnd: '2026-11-30' })]);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_100); });
      await waitFor(() => expect(live).toHaveTextContent(/^Your November (2026 )?statement is ready to check/));
      expect(importApi.listSessions).toHaveBeenCalledTimes(2);
      // Settled: nothing more is asked.
      const asked = vi.mocked(importJobsApi.recent).mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(importJobsApi.recent).toHaveBeenCalledTimes(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for both lists before it says anything', async () => {
    vi.mocked(importJobsApi.recent).mockReturnValue(new Promise(() => {}));
    show();
    expect(await screen.findByText('Loading your first statement')).toBeInTheDocument();
    expect(screen.queryByText('No statements yet')).toBeNull();
    expect(screen.queryByText('See where your money went last month')).toBeNull();
  });

  it('asks for a statement when the connection is gone, instead of loading for ever', async () => {
    onlineManager.setOnline(false);
    try {
      client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      client.setQueryData(['dashboard-summary'], await dashboardApi.summary());
      show(undefined, client);
      expect(await screen.findByRole('link', { name: 'Import statement' })).toBeInTheDocument();
      expect(screen.queryByText('Loading your first statement')).toBeNull();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('asks again by itself after a list did not load', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(importJobsApi.recent).mockRejectedValue(new Error('down'));
      vi.mocked(importApi.listSessions).mockRejectedValue(new Error('down'));
      show();
      await screen.findByText('See where your money went last month');
      // The card stays while the lists are on their way again.
      let answer: (list: ImportJobProgress[]) => void = () => {};
      vi.mocked(importJobsApi.recent).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      vi.mocked(importApi.listSessions).mockResolvedValue([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_100); });
      expect(screen.getByText('See where your money went last month')).toBeInTheDocument();
      await act(async () => { answer([job({ status: 'HELD_FOR_REVIEW' })]); });
      expect(await screen.findByText("We're checking your statement by hand")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sees an upload made since another page listed them', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    client.setQueryData(['import-jobs-recent'], []);
    client.setQueryData(['import-sessions'], []);
    vi.mocked(importJobsApi.recent).mockResolvedValue([job({})]);
    show(undefined, client);
    expect(await screen.findByText("We're reading your statement")).toBeInTheDocument();
  });

  it('knows a statement was added even when it holds nothing to count', async () => {
    const now = await dashboardApi.summary();
    vi.mocked(dashboardApi.summary).mockResolvedValue({ ...now, statementCount: 1 });
    show();
    expect(await screen.findByText('No income or spending to show yet')).toBeInTheDocument();
    expect(screen.getByText('1 statement added')).toBeInTheDocument();
    expect(screen.queryByText('No statements yet')).toBeNull();
  });

  it('asks for a statement when neither list loads, and still knows what the other one says', async () => {
    vi.mocked(importJobsApi.recent).mockRejectedValue(new Error('down'));
    vi.mocked(importApi.listSessions).mockRejectedValue(new Error('down'));
    const { unmount } = show();
    expect(await screen.findByRole('link', { name: 'Import statement' })).toBeInTheDocument();
    unmount();
    vi.mocked(importApi.listSessions).mockResolvedValue([review()]);
    show();
    expect(await screen.findByRole('button', { name: 'Finish checking' })).toBeInTheDocument();
  });
});

it('asks nothing about uploads for a customer with a statement', async () => {
  show();
  await sentence();
  expect(importJobsApi.recent).not.toHaveBeenCalled();
  expect(importApi.listSessions).not.toHaveBeenCalled();
});

describe('when something cannot be loaded', () => {
  it('says so in the hero, and the accounts still load on their own', async () => {
    vi.mocked(dashboardApi.summary).mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your money flow.")).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Your money' })).toBeInTheDocument();
    expect(await screen.findByText('HDFC Savings')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Net worth');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await sentence()).toHaveTextContent('You kept ₹66,446');
  });

  it('keeps older figures and says when they are from', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 12, 10, 42));
      show();
      await sentence();
      vi.mocked(dashboardApi.summary).mockRejectedValueOnce(new Error('down'));
      await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
      const line = await screen.findByText("We couldn't refresh. Showing figures from 10:42.");
      expect(await sentence()).toHaveTextContent('You kept ₹66,446');
      await userEvent.click(within(line.parentElement!).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByText(/Couldn't refresh/)).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('one section failing leaves the rest of the page alone', async () => {
    vi.mocked(reportsApi.trend).mockRejectedValue(new Error('down'));
    vi.mocked(goalsApi.list).mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your months.")).toBeInTheDocument();
    expect(await screen.findByText("We couldn't load your goals.")).toBeInTheDocument();
    expect(await sentence()).toHaveTextContent('You kept ₹66,446');
    expect(await screen.findByText('₹5,200 of ₹5,000')).toBeInTheDocument();
  });

  it('shows no figures and no heading for a month while it loads for the first time', async () => {
    vi.mocked(dashboardApi.summary).mockReturnValue(new Promise(() => {}));
    vi.mocked(accountsApi.list).mockReturnValue(new Promise(() => {}));
    show();
    expect(await screen.findByText('Loading your money flow')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('₹');
    expect(screen.queryByText('No statements yet')).toBeNull();
  });
});
