import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { dashboardApi, reportsApi, transactionsApi } from '../../api/endpoints';
import { headline } from '../../lib/moneyFlow';
import { flowOf, november, october } from '../../test/moneyFlowData';
import { monthLabelLong } from '../reportSections/reportFormat';
import { useMoneyMonth } from './useMoneyMonth';

vi.mock('../../api/endpoints', () => ({
  dashboardApi: { summary: vi.fn() },
  reportsApi: { availableMonths: vi.fn(), forMonth: vi.fn() },
  transactionsApi: { search: vi.fn() },
}));

const summary = { reportingMonth: '2026-11', reportingMonthIsCurrent: false, monthlyIncome: 145000, monthlyExpense: 78554, moneyFlow: november };
const september = flowOf({ month: '2026-09', result: 'NO_INCOME', shown: { expense: 41300 } });
const report = (flow: typeof november) => ({ month: flow.month, income: flow.income, expense: flow.expense, categories: [], moneyFlow: flow });

/** Every frame the page could have painted: the title, the answer under it and the state. */
let frames: { title: string; answer: string; status: string; firstLoad: boolean }[] = [];

function Page({ start }: { start?: string | null }) {
  const m = useMoneyMonth(start);
  const title = m.month ? monthLabelLong(m.month) : 'none';
  const answer = m.flow ? headline(m.flow) : '';
  frames.push({ title, answer, status: m.status, firstLoad: m.firstLoad });
  return (
    <>
      <h1>{title}</h1>
      <p data-testid="hero">{answer}</p>
      <p data-testid="status">{m.status}</p>
      <p data-testid="saved">{m.savedAt ?? ''}</p>
      <p data-testid="plain">{m.plain ? `${m.plain.income}/${m.plain.expense}` : ''}</p>
      <p data-testid="rows">{m.transactions.rows?.map((t) => t.description).join(',') ?? ''}</p>
      <p data-testid="rows-status">{m.transactions.status}</p>
      <p data-testid="months">{m.months.join(',')}</p>
      {['2026-08', '2026-09', '2026-10', '2026-11'].map((x) => <button key={x} onClick={() => m.setMonth(x)}>{x}</button>)}
      <button onClick={m.retry}>Try again</button>
    </>
  );
}

let client: QueryClient;
function open(start?: string | null) {
  return render(<QueryClientProvider client={client}><Page start={start} /></QueryClientProvider>);
}

function held<T>() {
  let give!: (v: T) => void;
  let fail!: (e: Error) => void;
  const promise = new Promise<T>((a, b) => { give = a; fail = b; });
  return { promise, give, fail };
}

const hero = () => screen.getByTestId('hero').textContent ?? '';
const status = () => screen.getByTestId('status').textContent;
const requests = () => [reportsApi.forMonth, transactionsApi.search, dashboardApi.summary, reportsApi.availableMonths]
  .reduce((n, f) => n + vi.mocked(f).mock.calls.length, 0);

beforeEach(() => {
  vi.resetAllMocks();
  frames = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  vi.mocked(dashboardApi.summary).mockResolvedValue(summary as never);
  vi.mocked(reportsApi.availableMonths).mockResolvedValue(['2026-08', '2026-09', '2026-10', '2026-11']);
  vi.mocked(reportsApi.forMonth).mockImplementation(async (m) => report(m === '2026-10' ? october : september) as never);
  vi.mocked(transactionsApi.search).mockImplementation(async (f) => ({ content: [{ id: f.dateFrom, description: `paid in ${f.dateFrom}` }] }) as never);
});

describe('useMoneyMonth', () => {
  it('opens on the reporting month with the figures the summary already carries', async () => {
    open();
    expect(status()).toBe('loading');
    await waitFor(() => expect(hero()).toBe('You kept ₹66,446 of the ₹1,45,000 that came in.'));
    expect(screen.getByRole('heading')).toHaveTextContent('November 2026');
    expect(status()).toBe('ready');
    expect(reportsApi.forMonth).not.toHaveBeenCalled();
    await waitFor(() => expect(transactionsApi.search).toHaveBeenCalledWith({
      dateFrom: '2026-11-01', dateTo: '2026-11-30', page: 0, size: 6, sortField: 'date', sortDir: 'desc',
    }));
  });

  it('never shows the old figures under the new month', async () => {
    open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    const answer = held<never>();
    vi.mocked(reportsApi.forMonth).mockReturnValueOnce(answer.promise);
    await userEvent.click(screen.getByText('2026-10'));
    expect(screen.getByRole('heading')).toHaveTextContent('October 2026');
    expect(hero()).not.toContain('₹');
    expect(screen.getByTestId('rows')).not.toHaveTextContent('2026-11-01');
    expect(status()).toBe('loading');
    await act(async () => answer.give(report(october) as never));
    await waitFor(() => expect(hero()).toBe('You kept ₹10,000 of the ₹1,00,000 that came in.'));
    expect(frames.filter((f) => f.title === 'October 2026' && f.answer.includes('66,446'))).toEqual([]);
  });

  it('swaps title and figures together for a loaded month', async () => {
    open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    await userEvent.click(screen.getByText('2026-10'));
    await waitFor(() => expect(hero()).toContain('₹10,000'));
    frames = [];
    await userEvent.click(screen.getByText('2026-11'));
    await userEvent.click(screen.getByText('2026-10'));
    expect(frames.length).toBeGreaterThan(1);
    for (const f of frames) {
      expect(f.status).toBe('ready');
      expect(f.answer).toContain(f.title === 'October 2026' ? '₹10,000' : '₹66,446');
    }
  });

  it('ignores an answer that arrives late', async () => {
    open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    const late = held<never>();
    vi.mocked(reportsApi.forMonth).mockReturnValueOnce(late.promise);
    await userEvent.click(screen.getByText('2026-10'));
    await userEvent.click(screen.getByText('2026-09'));
    await waitFor(() => expect(hero()).toContain('₹41,300'));
    await act(async () => late.give(report(october) as never));
    expect(screen.getByRole('heading')).toHaveTextContent('September 2026');
    expect(hero()).toContain('₹41,300');
  });

  it('makes at most two requests for a new month, none for a loaded one', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('rows')).toHaveTextContent('2026-11-01'));
    const before = requests();
    await userEvent.click(screen.getByText('2026-10'));
    await waitFor(() => expect(screen.getByTestId('rows')).toHaveTextContent('2026-10-01'));
    expect(requests() - before).toBe(2);
    await userEvent.click(screen.getByText('2026-11'));
    await userEvent.click(screen.getByText('2026-10'));
    await act(async () => {});
    expect(requests() - before).toBe(2);
  });

  it('keeps data when a refresh fails, says when it was saved, and recovers on retry', async () => {
    open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    const saved = screen.getByTestId('saved').textContent;
    vi.mocked(dashboardApi.summary).mockRejectedValueOnce(new Error('offline'));
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    expect(status()).toBe('stale');
    expect(hero()).toContain('₹66,446');
    expect(screen.getByTestId('saved').textContent).toBe(saved);
    await userEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(status()).toBe('ready'));
  });

  it('says the first load failed only when there is nothing to show, and tries again', async () => {
    vi.mocked(dashboardApi.summary).mockRejectedValueOnce(new Error('down'));
    open();
    await waitFor(() => expect(status()).toBe('failed'));
    expect(hero()).toBe('');
    await userEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(hero()).toContain('₹66,446'));
  });

  it("fails one month's figures without touching another's", async () => {
    open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    vi.mocked(reportsApi.forMonth).mockRejectedValueOnce(new Error('down'));
    await userEvent.click(screen.getByText('2026-10'));
    await waitFor(() => expect(status()).toBe('failed'));
    expect(hero()).toBe('');
    await userEvent.click(screen.getByText('2026-11'));
    expect(status()).toBe('ready');
  });

  it('does not stay on grey shapes while the browser is offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { onlineManager } = await import('@tanstack/react-query');
    onlineManager.setOnline(false);
    open();
    await waitFor(() => expect(status()).toBe('failed'));
    onlineManager.setOnline(true);
    online.mockRestore();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
  });

  it('counts up only for figures that were not there when the page opened', async () => {
    const first = open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    expect(frames[frames.length - 1].firstLoad).toBe(true);
    await userEvent.click(screen.getByText('2026-10'));
    expect(frames[frames.length - 1].firstLoad).toBe(false);
    first.unmount();
    frames = [];
    open();
    expect(frames[0]).toMatchObject({ status: 'ready', firstLoad: false });
  });

  it('opens on the month it is given, and on the reporting month when that one is outside the history', async () => {
    const one = open('2026-10');
    await waitFor(() => expect(hero()).toContain('₹10,000'));
    one.unmount();
    open('2019-01');
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    expect(reportsApi.forMonth).not.toHaveBeenCalledWith('2019-01');
  });

  it('keeps a quiet month between two others, which the list of months leaves out', async () => {
    vi.mocked(reportsApi.availableMonths).mockResolvedValue(['2026-08', '2026-10', '2026-11']);
    open();
    await waitFor(() => expect(hero()).toContain('₹66,446'));
    await userEvent.click(screen.getByText('2026-09'));
    await waitFor(() => expect(hero()).toContain('₹41,300'));
    expect(screen.getByTestId('months')).toHaveTextContent('2026-08,2026-09,2026-10,2026-11');
  });

  it('still offers the reporting month when the list of months fails', async () => {
    vi.mocked(reportsApi.availableMonths).mockRejectedValue(new Error('down'));
    open();
    await waitFor(() => expect(screen.getByTestId('months')).toHaveTextContent('2026-11'));
    expect(status()).toBe('ready');
  });

  it("opens a month picked in the chart even when the list of months failed or hasn't come", async () => {
    const months = held<string[]>();
    vi.mocked(reportsApi.availableMonths).mockReturnValue(months.promise);
    open();
    await screen.findByRole('heading', { name: 'November 2026' });
    await userEvent.click(screen.getByRole('button', { name: '2026-10' }));
    expect(screen.getByRole('heading', { name: 'October 2026' })).toBeInTheDocument();
    await act(async () => { months.fail(new Error('down')); await Promise.resolve(); });
    await waitFor(() => expect(hero()).toBe(headline(october)));
    expect(screen.getByTestId('months')).toHaveTextContent('2026-10,2026-11');
  });

  it('gives plain figures when the server sends no money flow', async () => {
    vi.mocked(dashboardApi.summary).mockResolvedValue({ ...summary, moneyFlow: undefined } as never);
    vi.mocked(reportsApi.forMonth).mockResolvedValue({ month: '2026-10', income: 100000, expense: 90000, categories: [] } as never);
    open();
    await waitFor(() => expect(screen.getByTestId('plain')).toHaveTextContent('145000/78554'));
    expect(status()).toBe('ready');
    await userEvent.click(screen.getByText('2026-10'));
    await waitFor(() => expect(screen.getByTestId('plain')).toHaveTextContent('100000/90000'));
  });

  it('has no month, and asks for no payments, in a new account', async () => {
    vi.mocked(dashboardApi.summary).mockResolvedValue({ ...summary, reportingMonth: null, moneyFlow: null } as never);
    vi.mocked(reportsApi.availableMonths).mockResolvedValue([]);
    open();
    await waitFor(() => expect(status()).toBe('ready'));
    expect(screen.getByRole('heading')).toHaveTextContent('none');
    expect(transactionsApi.search).not.toHaveBeenCalled();
  });
});
