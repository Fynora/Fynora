import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { DashboardRangeSummary } from '../../types';
import { dashboardApi } from '../../api/endpoints';
import { RangeTotals } from './RangeTotals';

vi.mock('../../api/endpoints', () => ({ dashboardApi: { rangeSummary: vi.fn() } }));

const summary = (over: Partial<DashboardRangeSummary> = {}): DashboardRangeSummary => ({
  rangeType: 'LAST_6_MONTHS', startDate: '2026-06-01', endDate: '2026-11-30',
  previousStartDate: '2025-12-01', previousEndDate: '2026-05-31',
  incomeTotal: 600000, expenseTotal: 450000, netSavingsTotal: 150000, savingsRatePct: 25, savingsRateGateReason: null,
  incomeDeltaPct: 12.5, expenseDeltaPct: -4, netDeltaPct: 30, comparisonGateReason: null, comparisonGateMinTransactions: 5,
  unresolvedInflow: 0, unresolvedInflowCount: 0, unresolvedTopReason: null, ...over,
} as DashboardRangeSummary);

const api = vi.mocked(dashboardApi.rangeSummary);

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><RangeTotals /></MemoryRouter></QueryClientProvider>);
  return client;
}
const total = (id: string) => within(screen.getByTestId(`range-${id}`));

beforeEach(() => {
  api.mockReset().mockResolvedValue(summary());
});

describe('RangeTotals', () => {
  it('shows the four totals for the last 6 months, each against the 6 months before', async () => {
    renderCard();

    await screen.findByTestId('range-income');
    expect(api).toHaveBeenCalledWith('LAST_6_MONTHS', undefined, undefined);
    expect(screen.getByText('Jun–Nov 2026')).toBeInTheDocument();
    expect(total('income').getByText('₹6,00,000')).toBeInTheDocument();
    expect(total('income').getByText('▲ 12.5%')).toBeInTheDocument();
    expect(total('income').getByText('vs previous 6 months')).toBeInTheDocument();
    expect(total('expense').getByText('₹4,50,000')).toBeInTheDocument();
    expect(total('expense').getByText('▼ 4.0%')).toHaveClass('text-success');
    expect(total('net').getByText('₹1,50,000')).toBeInTheDocument();
    expect(total('rate').getByText('25%')).toBeInTheDocument();
  });

  it.each([['Last 3 months', 'LAST_3_MONTHS'], ['Last 12 months', 'LAST_12_MONTHS'], ['Last 24 months', 'LAST_24_MONTHS']])(
    'offers %s', async (label, rangeType) => {
      const user = userEvent.setup();
      renderCard();
      await screen.findByTestId('range-income');
      await user.selectOptions(screen.getByLabelText('Period for these totals'), label);
      await waitFor(() => expect(api).toHaveBeenCalledWith(rangeType, undefined, undefined));
    });

  it('offers custom dates, and asks for nothing until both are in', async () => {
    const user = userEvent.setup();
    renderCard();
    await screen.findByTestId('range-income');
    api.mockClear().mockResolvedValue(summary({ rangeType: 'CUSTOM', startDate: '2026-03-15', endDate: '2026-08-20' }));

    await user.selectOptions(screen.getByLabelText('Period for these totals'), 'Custom dates');
    expect(screen.getByText('Pick a start and an end date to see these totals.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-03-15' } });
    expect(api).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-08-20' } });

    await waitFor(() => expect(api).toHaveBeenCalledWith('CUSTOM', '2026-03-15', '2026-08-20'));
    expect(await screen.findByText('Mar 15, 2026 – Aug 20, 2026')).toBeInTheDocument();
    expect(total('income').getByText('vs previous 159 days')).toBeInTheDocument();
  });

  it('shows no rate while money is not counted, and says what is waiting', async () => {
    api.mockResolvedValue(summary({ unresolvedInflow: 80000, unresolvedInflowCount: 2 }));
    renderCard();

    await screen.findByTestId('range-income');
    expect(total('rate').getByText('—')).toBeInTheDocument();
    expect(total('rate').getByText("Some money isn't counted yet")).toBeInTheDocument();
    expect(screen.queryByText('25%')).not.toBeInTheDocument();
    expect(screen.getByText("₹80,000 more came in and isn't counted yet.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tell us what it is' }))
      .toHaveAttribute('href', '/app/money-review?start=2026-06-01&end=2026-11-30');
  });

  it('says why there is no rate, and why there is no comparison', async () => {
    api.mockResolvedValue(summary({
      incomeTotal: 0, savingsRatePct: null, savingsRateGateReason: 'NO_INCOME', incomeDeltaPct: null, expenseDeltaPct: null,
      netDeltaPct: null, comparisonGateReason: 'PRIOR_PERIOD_BEFORE_HISTORY',
    }));
    const user = userEvent.setup();
    renderCard();

    await screen.findByTestId('range-income');
    expect(total('rate').getByText('No income counted yet')).toBeInTheDocument();
    await user.click(total('income').getByRole('button', { name: 'Why?' }));
    expect(total('income').getByText(/reaches back before your account's own history began/)).toBeInTheDocument();
  });

  it.each([
    [80000, "Some money in this period isn't counted yet, so it can't be compared."],
    [0, "There is no full income figure for the earlier period to compare with."],
  ])('compares only expenses when income is not settled, and says why (%s waiting now)', async (unresolvedInflow, why) => {
    api.mockResolvedValue(summary({ unresolvedInflow, incomeDeltaPct: null, netDeltaPct: null }));
    const user = userEvent.setup();
    renderCard();

    await screen.findByTestId('range-income');
    expect(total('expense').getByText('▼ 4.0%')).toBeInTheDocument();
    for (const id of ['income', 'net']) {
      await user.click(total(id).getByRole('button', { name: 'Why?' }));
      expect(total(id).getByText(why)).toBeInTheDocument();
    }
  });

  it('does not call a period unsettled for less than half a rupee', async () => {
    api.mockResolvedValue(summary({ unresolvedInflow: 0.49, savingsRatePct: 31 }));
    renderCard();

    await screen.findByTestId('range-income');
    expect(total('rate').getByText('31%')).toBeInTheDocument();
    expect(screen.queryByText(/isn't counted yet/)).not.toBeInTheDocument();
  });

  it('names the account whose statements stop before the period ends', async () => {
    api.mockResolvedValue(summary({ statementBehind: { accountName: 'Sample Card', coveredThrough: '2026-11-08', accountCount: 1 } as never }));
    renderCard();
    expect(await screen.findByText(/November is partial so far: Sample Card's latest data ends Nov 8/)).toBeInTheDocument();
  });

  it("gives the server's own reason when it refuses the dates, and keeps the picker", async () => {
    api.mockRejectedValue({ response: { data: { message: 'End date must be after start date' } } });
    renderCard();
    expect(await screen.findByText('End date must be after start date')).toBeInTheDocument();
    expect(screen.getByLabelText('Period for these totals')).toBeInTheDocument();
  });

  it('keeps the figures it has when a later refresh fails', async () => {
    const client = renderCard();
    await screen.findByTestId('range-income');
    api.mockRejectedValue(new Error('offline'));
    await client.refetchQueries();
    expect(total('income').getByText('₹6,00,000')).toBeInTheDocument();
  });
});
