import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { accountsApi, budgetsApi, goalsApi } from '../../api/endpoints';
import type { DashboardSummary } from '../../types';
import { TodayPart } from './TodayPart';

vi.mock('../../api/endpoints', () => ({
  accountsApi: { list: vi.fn() }, budgetsApi: { list: vi.fn() }, goalsApi: { list: vi.fn() },
}));

const account = (id: string, over: object = {}) => ({ id, name: `Account ${id}`, accountType: 'SAVINGS', balance: 1000, bank: 'HDFC', accountNumberMasked: 'XX1234', ...over });
const summary = {
  netWorth: 358790.4, cardsWithUnknownAmountOwed: 0, healthScoreAvailable: true, healthScore: 76, healthLabel: 'Good', healthScoreDeltaVsLastMonth: 3,
  healthSparkline: [], healthBreakdown: { 'Savings Rate': 90, 'Debt Score': 80, 'Emergency Fund': 40, 'Spend Consistency': 70, 'Cash Flow Stability': null },
  healthBreakdownDetail: { 'Savings Rate': 'You keep 30%.', 'Debt Score': 'Low.', 'Emergency Fund': '2 months.', 'Spend Consistency': 'Steady.', 'Cash Flow Stability': 'Needs 3 months.' },
  healthTopOpportunityFactor: 'Emergency Fund', healthTopOpportunityPotentialGain: 8, healthScoreTransactionCount: 40, healthScoreMinTransactions: 10,
} as unknown as DashboardSummary;

function show(over: Partial<DashboardSummary> = {}, hasTransactions = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}><MemoryRouter>
      <TodayPart summary={{ ...summary, ...over }} hasTransactions={hasTransactions} needsYou={<p>the list</p>} />
    </MemoryRouter></QueryClientProvider>);
}

describe('TodayPart', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 12, 9));
    vi.mocked(accountsApi.list).mockReset().mockResolvedValue([account('1'), account('2', { accountType: 'CREDIT_CARD', balance: 38260 }), account('3', { accountType: 'INVESTMENT' })] as never);
    vi.mocked(budgetsApi.list).mockReset().mockResolvedValue([{ id: 'b', categoryName: 'Dining', monthlyLimit: 1000, spentThisMonth: 1500 }] as never);
    vi.mocked(goalsApi.list).mockReset().mockResolvedValue([{ id: 'g', name: 'Trip', targetAmount: 100, currentAmount: 120 }] as never);
  });
  afterEach(() => { vi.useRealTimers(); });

  it("names today's date and the budget month", async () => {
    show();
    expect(screen.getByRole('heading', { name: 'Where you stand today' })).toBeInTheDocument();
    expect(screen.getByText("12 December 2026. Doesn't change with the month above.")).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: "December's budgets, and goals" })).toBeInTheDocument();
  });

  it('gives net worth, what is owed on cards, and the accounts', async () => {
    show();
    expect(await screen.findByText('After ₹38,260 owed on cards')).toBeInTheDocument();
    expect(screen.getByText('₹3,58,790')).toBeInTheDocument();
    expect(screen.getByText('Account 1')).toBeInTheDocument();
    expect(screen.queryByText('Account 3')).toBeNull();
  });

  it('says when a card is left out, and offers to add what is owed', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([account('2', { accountType: 'CREDIT_CARD', balance: 0, amountOwedKnown: false })] as never);
    show({ cardsWithUnknownAmountOwed: 1 });
    expect(await screen.findByText("Leaves out 1 card whose amount owed isn't known.")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /Add/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('says when a bank account is left out, and shows no figure for it', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([account('1', { balance: 5200, balanceSource: 'NOT_KNOWN' })] as never);
    show({ accountsWithUnknownBalance: 1, cardsWithUnknownAmountOwed: 1 });
    expect(await screen.findByText("Leaves out 1 account and 1 card whose balance isn't known.")).toBeInTheDocument();
    expect(await screen.findByText('Balance not known')).toBeInTheDocument();
    expect(screen.queryByText(/5,200/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add it' }));
    expect(screen.getByRole('dialog', { name: 'What is the balance of Account 1 today?' })).toBeInTheDocument();
  });

  it('keeps the real share of a budget or goal past 100%', async () => {
    show();
    expect(await screen.findByText('150%')).toBeInTheDocument();
    expect(await screen.findByText('120%')).toBeInTheDocument();
  });

  it('does not call a goal full before it is', async () => {
    vi.mocked(goalsApi.list).mockResolvedValue([{ id: 'g', name: 'Trip', targetAmount: 100000, currentAmount: 99700 }] as never);
    show();
    expect(await screen.findByText('99%')).toBeInTheDocument();
    expect(screen.queryByText('100%')).toBeNull();
  });

  it('shows the three budgets closest to their limit, the closest first', async () => {
    vi.mocked(budgetsApi.list).mockResolvedValue([
      { id: '1', categoryName: 'Rent', monthlyLimit: 40000, spentThisMonth: 20000 }, { id: '2', categoryName: 'Fuel', monthlyLimit: 3000, spentThisMonth: 900 },
      { id: '3', categoryName: 'Gifts', monthlyLimit: 1000, spentThisMonth: 0 }, { id: '4', categoryName: 'Dining', monthlyLimit: 1000, spentThisMonth: 990 },
    ] as never);
    show();
    await screen.findByText('Dining');
    expect(screen.getAllByText(/^(Rent|Fuel|Gifts|Dining)$/).map((e) => e.textContent)).toEqual(['Dining', 'Rent', 'Fuel']);
  });

  it('one section failing leaves the others, with its own Try again', async () => {
    vi.mocked(budgetsApi.list).mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your budgets.")).toBeInTheDocument();
    expect(await screen.findByText('Account 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Dining')).toBeInTheDocument();
  });

  it('opens all five health factors, with Create goal', async () => {
    show();
    expect(screen.getByText('76')).toBeInTheDocument();
    expect(screen.getByText('up 3 since your last score')).toBeInTheDocument();
    const details = screen.getByRole('button', { name: 'See details' });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(details);
    for (const name of Object.keys(summary.healthBreakdown)) expect(screen.getByTestId(`health-factor-${name}`)).toBeInTheDocument();
    expect(within(screen.getByTestId('health-factor-Cash Flow Stability')).getByText('Not enough data yet')).toBeInTheDocument();
    expect(screen.getByText(/emergency fund is the biggest opportunity/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create goal' })).toHaveAttribute('href', '/app/goals');
  });

  it('shows how far the score is from its first reading', () => {
    show({ healthScoreAvailable: false, healthScore: null, healthScoreTransactionCount: 4 });
    expect(screen.getByText('4 of 10 transactions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See details' })).toBeNull();
  });

  it('still stands with an account and no transactions, without a score', async () => {
    show({}, false);
    expect(await screen.findByText('Account 1')).toBeInTheDocument();
    expect(screen.queryByText('Financial health')).toBeNull();
  });
});
