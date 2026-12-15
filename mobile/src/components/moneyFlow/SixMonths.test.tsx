import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reportsApi, type ReportTrendPoint } from '../../api/endpoints';
import { trendLabel } from '../../lib/moneyFlow';
import { expectHaptics } from '../../test/haptics';
import { flowOf } from '../../test/moneyFlowData';
import type { MoneyFlowResult, MoneyFlowShown, MonthReachCode } from '../../types';
import { SixMonths } from './SixMonths';

jest.mock('../../api/endpoints', () => ({ reportsApi: { trend: jest.fn() } }));
const trend = reportsApi.trend as jest.Mock;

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
const onPick = jest.fn();
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><SixMonths newest="2026-11" month="2026-11" onPick={onPick} /></QueryClientProvider>);
}
const rows = () => within(screen.getByTestId('months')).getAllByRole('button');
const loaded = (n = 5) => waitFor(() => expect(rows()).toHaveLength(n));
const textOf = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');
const widths = (row: ReactTestInstance) => within(row).getAllByTestId(/^bar-/).map((b) =>
  [String(b.props.testID).slice(4), Math.round(parseFloat(String(StyleSheet.flatten(b.props.style).width)) * 100) / 100]);

beforeEach(() => { onPick.mockClear(); trend.mockReset().mockResolvedValue(POINTS); });

describe('SixMonths', () => {
  it('asks once for six months and draws them on one rupee scale, with what went over income apart', async () => {
    show();
    await loaded();
    expect(trend).toHaveBeenCalledTimes(1);
    expect(trend).toHaveBeenCalledWith('2026-11', 6);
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
    await loaded();
    rows().forEach((row, i) => expect(textOf(row)).toContain(trendLabel(POINTS[i])));
    expect(textOf(rows()[0])).toContain('Jul*');
    expect(textOf(rows()[1])).toMatch(/^Aug₹/);
    expect(rows()[0].props.accessibilityLabel).toBe('July 2026, not complete: income ₹1,00,000, expenses ₹60,000, ₹40,000 kept');
    expect(screen.getByText('* not complete')).toBeOnTheScreen();
    expect(screen.getByText('+ at least')).toBeOnTheScreen();
  });

  it('explains only the marks that are there', async () => {
    trend.mockResolvedValue([point('2026-11', 'KEPT', { income: 10, expense: 5, kept: 5, leftOver: 5 })]);
    show();
    await loaded(1);
    for (const key of ['* not complete', '+ at least', 'Over income']) expect(screen.queryByText(key)).toBeNull();
  });

  it('opens a month, and shows which one is open', async () => {
    show();
    await loaded();
    expect(rows()[4]).toBeSelected();
    expect(rows()[1]).not.toBeSelected();
    fireEvent.press(rows()[1]);
    expect(onPick).toHaveBeenCalledWith('2026-08');
    expectHaptics({ selection: 1 });
    for (const b of screen.getAllByRole('button')) expect(StyleSheet.flatten(b.props.style).minHeight).toBeGreaterThanOrEqual(44);
  });

  it('shows three or twelve months on request', async () => {
    show();
    await loaded();
    fireEvent.press(screen.getByRole('button', { name: '12 months' }));
    await waitFor(() => expect(trend).toHaveBeenLastCalledWith('2026-11', 12));
    expect(screen.getByRole('button', { name: '12 months' })).toBeSelected();
    expect(screen.getByRole('button', { name: '6 months' })).not.toBeSelected();
    await loaded();
  });

  it('says so when the months cannot be loaded, and tries again', async () => {
    trend.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your months.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await loaded();
  });

  it('gives what was spent when an older server sends no result', async () => {
    trend.mockResolvedValue([{ month: '2026-11', income: 100, expense: 80.4, transactionCount: 2, complete: true }]);
    show();
    await loaded(1);
    expect(textOf(rows()[0])).toContain('₹80 spent');
    expect(widths(rows()[0])).toEqual([['spent', 80]]);
  });
});
