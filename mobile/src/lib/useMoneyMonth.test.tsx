import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { dashboardApi, reportsApi, transactionsApi } from '../api/endpoints';
import { flowOf, november, october } from '../test/moneyFlowData';
import type { MoneyFlow } from '../types';
import { useMoneyMonth } from './useMoneyMonth';

jest.mock('../api/endpoints', () => ({
  dashboardApi: { summary: jest.fn() },
  reportsApi: { availableMonths: jest.fn(), forMonth: jest.fn() },
  transactionsApi: { search: jest.fn() },
}));
const summaryApi = dashboardApi.summary as jest.Mock;
const months = reportsApi.availableMonths as jest.Mock;
const forMonth = reportsApi.forMonth as jest.Mock;
const search = transactionsApi.search as jest.Mock;

const summary = { reportingMonth: '2026-11', reportingMonthIsCurrent: false, monthlyIncome: 145000, monthlyExpense: 78554, moneyFlow: november };
const september = flowOf({ month: '2026-09', result: 'NO_INCOME', shown: { expense: 41300 } });
const report = (flow: MoneyFlow) => ({ month: flow.month, income: flow.income, expense: flow.expense, categories: [], moneyFlow: flow });

let client: QueryClient;
/** Every frame the page could have painted. */
let frames: { month: string | null; flowMonth: string | undefined; status: string }[] = [];
function open() {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => {
    const m = useMoneyMonth();
    frames.push({ month: m.month, flowMonth: m.flow?.month, status: m.status });
    return m;
  }, { wrapper }).result;
}
async function opened() {
  const result = open();
  await waitFor(() => expect(result.current.flow).toBe(november));
  await waitFor(() => expect(result.current.transactions.status).toBe('ready'));
  return result;
}
function held<T>() {
  let give!: (v: T) => void;
  const promise = new Promise<T>((a) => { give = a; });
  return { promise, give };
}

beforeEach(() => {
  frames = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  summaryApi.mockReset().mockResolvedValue(summary);
  months.mockReset().mockResolvedValue(['2026-08', '2026-09', '2026-10', '2026-11']);
  forMonth.mockReset().mockImplementation(async (m: string) => report(m === '2026-10' ? october : september));
  search.mockReset().mockImplementation(async (f: { dateFrom: string }) => ({ content: [{ id: f.dateFrom }] }));
});
afterEach(() => onlineManager.setOnline(true));

describe('useMoneyMonth', () => {
  it('opens on the reporting month with the figures the summary already carries', async () => {
    const m = open();
    expect(m.current.status).toBe('loading');
    await waitFor(() => expect(m.current.flow).toBe(november));
    expect(m.current).toMatchObject({ month: '2026-11', status: 'ready', firstLoad: true });
    expect(forMonth).not.toHaveBeenCalled();
    await waitFor(() => expect(search).toHaveBeenCalledWith({
      dateFrom: '2026-11-01', dateTo: '2026-11-30', page: 0, size: 6, sortField: 'date', sortDir: 'desc',
    }));
  });

  it('never shows the old figures under the new month', async () => {
    const m = await opened();
    const answer = held<unknown>();
    forMonth.mockReturnValueOnce(answer.promise);
    act(() => m.current.setMonth('2026-10'));
    expect(m.current).toMatchObject({ month: '2026-10', flow: null, plain: null, status: 'loading', firstLoad: false });
    expect(m.current.transactions.rows).toBeUndefined();
    await act(async () => answer.give(report(october)));
    await waitFor(() => expect(m.current.flow).toBe(october));
    expect(frames.filter((f) => f.flowMonth && f.flowMonth !== f.month)).toEqual([]);
  });

  it('swaps title and figures together for a loaded month, with no more requests', async () => {
    const m = await opened();
    act(() => m.current.setMonth('2026-10'));
    await waitFor(() => expect(m.current.transactions.rows).toEqual([{ id: '2026-10-01' }]));
    expect(forMonth).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(2);
    frames = [];
    act(() => m.current.setMonth('2026-11'));
    act(() => m.current.setMonth('2026-10'));
    for (const f of frames) expect(f).toEqual({ month: f.month, flowMonth: f.month, status: 'ready' });
    expect(forMonth.mock.calls.length + search.mock.calls.length).toBe(3);
  });

  it('ignores an answer that arrives late', async () => {
    const m = await opened();
    const late = held<unknown>();
    forMonth.mockReturnValueOnce(late.promise);
    act(() => m.current.setMonth('2026-10'));
    act(() => m.current.setMonth('2026-09'));
    await waitFor(() => expect(m.current.flow).toBe(september));
    await act(async () => late.give(report(october)));
    expect(m.current.flow).toBe(september);
  });

  it('keeps data when a refresh fails, says when it was saved, and recovers on retry', async () => {
    const m = await opened();
    const { savedAt } = m.current;
    summaryApi.mockRejectedValueOnce(new Error('down'));
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    await waitFor(() => expect(m.current.status).toBe('stale'));
    expect(m.current).toMatchObject({ flow: november, savedAt });
    act(() => m.current.retry());
    await waitFor(() => expect(m.current.status).toBe('ready'));
  });

  it('says the first load failed only when there is nothing to show, and tries again', async () => {
    summaryApi.mockRejectedValueOnce(new Error('down'));
    const m = open();
    await waitFor(() => expect(m.current.status).toBe('failed'));
    expect(m.current.flow).toBeNull();
    act(() => m.current.retry());
    await waitFor(() => expect(m.current.flow).toBe(november));
  });

  it("offline, gives a saved month with its figures and no figures for one that isn't saved", async () => {
    client.setQueryData(['report', '2026-09'], report(september), { updatedAt: 1000 });
    const m = await opened();
    act(() => onlineManager.setOnline(false));
    act(() => m.current.setMonth('2026-09'));
    await waitFor(() => expect(m.current).toMatchObject({ flow: september, status: 'stale', savedAt: 1000 }));
    act(() => m.current.setMonth('2026-10'));
    await waitFor(() => expect(m.current.status).toBe('failed'));
    expect(m.current).toMatchObject({ month: '2026-10', flow: null, plain: null });
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(m.current.flow).toBe(october));
  });

  // The tab stays open behind the others, so the page is still here when a newer statement comes in.
  it('moves on to a newer month after an import, also when the newest one had been chosen', async () => {
    const december = flowOf({ ...november, month: '2026-12' });
    const m = await opened();
    act(() => m.current.setMonth('2026-10'));
    await waitFor(() => expect(m.current.flow).toBe(october));
    act(() => m.current.setMonth('2026-11'));
    summaryApi.mockResolvedValue({ ...summary, reportingMonth: '2026-12', moneyFlow: december });
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    await waitFor(() => expect(m.current).toMatchObject({ month: '2026-12', flow: december }));
  });

  it('stays on an older month that was chosen when a newer statement comes in', async () => {
    const m = await opened();
    act(() => m.current.setMonth('2026-10'));
    await waitFor(() => expect(m.current.flow).toBe(october));
    summaryApi.mockResolvedValue({ ...summary, reportingMonth: '2026-12' });
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    await waitFor(() => expect(m.current.reportingMonth).toBe('2026-12'));
    expect(m.current.month).toBe('2026-10');
  });

  it('keeps a quiet month between two others, which the list of months leaves out', async () => {
    months.mockResolvedValue(['2026-08', '2026-10', '2026-11']);
    const m = await opened();
    act(() => m.current.setMonth('2026-09'));
    await waitFor(() => expect(m.current.flow).toBe(september));
    expect(m.current.months).toEqual(['2026-08', '2026-09', '2026-10', '2026-11']);
  });

  it('opens a month picked in the chart even when the list of months failed, and never one before the history', async () => {
    const m = await opened();
    act(() => m.current.setMonth('2019-01'));
    expect(m.current.month).toBe('2026-11');
    client.clear();
    months.mockRejectedValue(new Error('down'));
    const other = await opened();
    expect(other.current.months).toEqual(['2026-11']);
    act(() => other.current.setMonth('2026-10'));
    await waitFor(() => expect(other.current.flow).toBe(october));
  });

  it('gives plain figures when the server sends no money flow', async () => {
    summaryApi.mockResolvedValue({ ...summary, moneyFlow: undefined });
    forMonth.mockResolvedValue({ month: '2026-10', income: 100000, expense: 90000, categories: [] });
    const m = open();
    await waitFor(() => expect(m.current.plain).toEqual({ income: 145000, expense: 78554 }));
    act(() => m.current.setMonth('2026-10'));
    await waitFor(() => expect(m.current.plain).toEqual({ income: 100000, expense: 90000 }));
  });

  it('has no month, and asks for no payments, in a new account', async () => {
    summaryApi.mockResolvedValue({ ...summary, reportingMonth: null, moneyFlow: null });
    months.mockResolvedValue([]);
    const m = open();
    await waitFor(() => expect(m.current.status).toBe('ready'));
    expect(m.current.month).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });
});
