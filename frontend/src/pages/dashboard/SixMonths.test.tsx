import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reportsApi, type ReportTrendPoint } from '../../api/endpoints';
import { trendLabel } from '../../lib/moneyFlow';
import { flowOf } from '../../test/moneyFlowData';
import type { MoneyFlowResult, MoneyFlowShown, MonthReachCode } from '../../types';
import { SixMonths } from './SixMonths';

vi.mock('../../api/endpoints', () => ({ reportsApi: { trend: vi.fn() } }));

const point = (month: string, result: MoneyFlowResult, shown: Partial<MoneyFlowShown>, reach: MonthReachCode = 'REACHES_END'): ReportTrendPoint => {
  const flow = flowOf({ shown });
  return { month, income: flow.income, expense: flow.expense, transactionCount: 9, complete: reach === 'REACHES_END', result, reach, shown: flow.shown };
};
const POINTS = [
  point('2026-07', 'KEPT', { income: 100000, expense: 60000, kept: 40000, leftOver: 40000 }, 'STATEMENTS_MISSING'),
  point('2026-08', 'OVERSPENT', { income: 80000, expense: 120000, kept: -40000, leftOver: -40000 }),
  point('2026-09', 'UNSETTLED', { income: 10000, expense: 30000, uncounted: 90000, kept: -20000, leftOver: -20000 }),
  point('2026-10', 'OVERSPENT_AT_LEAST', { income: 10000, expense: 60000, uncounted: 20000, kept: -50000, leftOver: -50000 }),
  point('2026-11', 'KEPT_AT_LEAST', { income: 100000, expense: 90000, uncounted: 5000, kept: 10000, leftOver: 10000 }),
];
const onPick = vi.fn();

function show(month = '2026-11') {
  onPick.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SixMonths newest="2026-11" month={month} onPick={onPick} /></QueryClientProvider>);
}
const rows = () => within(screen.getByRole('group', { name: 'Months' })).getAllByRole('button');
const widths = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>('[data-bar]')].map((b) => [b.dataset.bar, Math.round(parseFloat(b.style.width) * 100) / 100]);

describe('SixMonths', () => {
  beforeEach(() => { vi.mocked(reportsApi.trend).mockReset().mockResolvedValue(POINTS); });

  it('asks once for the six months up to the newest, whichever month is open', async () => {
    show('2026-10');
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(reportsApi.trend).toHaveBeenCalledExactlyOnceWith('2026-11', 6);
  });

  it('draws every month on one rupee scale, with what went over income apart', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(rows().map(widths)).toEqual([
      [['spent', 50], ['kept', 33.33]],
      [['spent', 66.67], ['over', 33.33]],
      [['spent', 25]],
      [['spent', 25], ['over', 25]],
      [['spent', 75], ['kept', 8.33]],
    ]);
  });

  it('says each month in words, and marks one that is not complete', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(5));
    rows().forEach((row, i) => expect(row).toHaveTextContent(trendLabel(POINTS[i])));
    expect(rows()[0]).toHaveTextContent('Jul*');
    expect(rows()[1]).toHaveTextContent(/^Aug₹/);
    expect(rows()[0]).toHaveAccessibleName('July 2026, not complete: income ₹1,00,000, expenses ₹60,000, ₹40,000 kept');
    expect(screen.getByText('* not complete')).toBeInTheDocument();
    expect(screen.getByText('+ at least')).toBeInTheDocument();
  });

  it('explains only the marks that are there', async () => {
    vi.mocked(reportsApi.trend).mockResolvedValue([point('2026-11', 'KEPT', { income: 10, expense: 5, kept: 5, leftOver: 5 })]);
    show();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByText('* not complete')).toBeNull();
    expect(screen.queryByText('+ at least')).toBeNull();
    expect(screen.queryByText('Over income')).toBeNull();
  });

  it('opens a month, and shows which one is open', async () => {
    show('2026-11');
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(rows().map((r) => r.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false', 'true']);
    await userEvent.click(rows()[1]);
    expect(onPick).toHaveBeenCalledExactlyOnceWith('2026-08');
  });

  it('shows three or twelve months on request', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(5));
    await userEvent.click(screen.getByRole('button', { name: '12 months' }));
    await waitFor(() => expect(reportsApi.trend).toHaveBeenLastCalledWith('2026-11', 12));
    expect(screen.getByRole('button', { name: '12 months' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '6 months' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('says so when the months cannot be loaded, and tries again', async () => {
    vi.mocked(reportsApi.trend).mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your months.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(5));
  });

  it('gives what was spent when an older server sends no result', async () => {
    vi.mocked(reportsApi.trend).mockResolvedValue([{ month: '2026-11', income: 100, expense: 80.4, transactionCount: 2, complete: true }]);
    show();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent('₹80 spent');
    expect(widths(rows()[0])).toEqual([['spent', 80]]);
  });
});
