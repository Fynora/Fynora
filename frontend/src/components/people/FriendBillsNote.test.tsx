import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reportsApi, type ReportData } from '../../api/endpoints';
import { FriendBillsNote, wholeMonth } from './FriendBillsNote';
import { MONEY_FIGURE_KEYS } from '../../lib/invalidateMoneyFigures';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({ reportsApi: { forMonth: vi.fn() } }));
const forMonth = vi.mocked(reportsApi.forMonth);

const item = (amount: number, categoryId: string | null) =>
  ({ txnId: null, date: '2026-11-08', label: 'Sample Priya: Sample dinner', amount, fromUser: null, categoryId });

const report = (items: ReturnType<typeof item>[]): ReportData => ({
  month: '2026-11', income: 0, expense: 0, categories: [],
  withPeople: { notSpending: [], cameBack: [], letGo: null, settledInCash: null,
    friendBills: { kind: 'FRIEND_BILL', amount: items.reduce((a, i) => a + i.amount, 0), items } },
});

function show(categoryId: string | undefined, from: string | undefined, to: string | undefined) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <FriendBillsNote categoryId={categoryId} from={from} to={to} />
    </QueryClientProvider>,
  );
}

beforeEach(() => { forMonth.mockReset(); });

describe('FriendBillsNote', () => {
  it('categoryDrillNamesFriendBills: the month\'s friend bills in that category, above the list', async () => {
    forMonth.mockResolvedValue(report([item(1000, 'c-food'), item(250.5, 'c-food'), item(500, 'c-travel')]));
    show('c-food', '2026-11-01', '2026-11-30');
    expect(await screen.findByText('Also counts ₹1,250.50, your part of bills friends paid.')).toBeInTheDocument();
    expect(forMonth).toHaveBeenCalledWith('2026-11');
  });

  it('refreshedWhenAFriendBillChanges: a save refreshes money figures, and the note with them', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    forMonth.mockResolvedValue(report([item(1000, 'c-food')]));
    render(
      <QueryClientProvider client={client}>
        <FriendBillsNote categoryId="c-food" from="2026-11-01" to="2026-11-30" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Also counts ₹1,000, your part of bills friends paid.')).toBeInTheDocument();

    forMonth.mockResolvedValue(report([item(750, 'c-food')]));
    MONEY_FIGURE_KEYS.forEach((key) => { void client.invalidateQueries({ queryKey: [key] }); });
    expect(await screen.findByText('Also counts ₹750, your part of bills friends paid.')).toBeInTheDocument();
  });

  it('saysNothingWithNoneInTheCategory', async () => {
    forMonth.mockResolvedValue(report([item(500, 'c-travel')]));
    show('c-food', '2026-11-01', '2026-11-30');
    await waitFor(() => expect(forMonth).toHaveBeenCalled());
    expect(screen.queryByText(/Also counts/)).toBeNull();
  });

  it('asksNothingUnlessOneCategoryOverOneWholeMonth', () => {
    show(undefined, '2026-11-01', '2026-11-30');
    show('c-food', '2026-11-02', '2026-11-30');
    show('c-food', '2026-11-01', undefined);
    expect(forMonth).not.toHaveBeenCalled();
  });

  it('saysNothingWhenTheReportFails', async () => {
    forMonth.mockRejectedValue(new Error('offline'));
    show('c-food', '2026-11-01', '2026-11-30');
    await waitFor(() => expect(forMonth).toHaveBeenCalled());
    expect(screen.queryByText(/Also counts/)).toBeNull();
  });

  it('wholeMonth reads only a range from a month\'s first day to its last', () => {
    expect(wholeMonth('2026-02-01', '2026-02-28')).toBe('2026-02');
    expect(wholeMonth('2028-02-01', '2028-02-28')).toBeNull();
    expect(wholeMonth('2028-02-01', '2028-02-29')).toBe('2028-02');
    expect(wholeMonth('2026-11-01', '2026-12-31')).toBeNull();
    expect(wholeMonth(undefined, '2026-11-30')).toBeNull();
  });
});
