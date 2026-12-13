import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { activationApi, exitSurveyApi, onboardingApi, transactionsApi } from '../../api/endpoints';
import { readSeen, writeSeen } from '../../lib/noticeQueue';
import { localDateKey } from '../../lib/dashboardQuickSort';
import { NoticeSlot } from './NoticeSlot';

vi.mock('../../api/endpoints', async (original) => ({
  ...(await original<typeof import('../../api/endpoints')>()),
  onboardingApi: { getChecklist: vi.fn() },
  activationApi: { question: vi.fn(), answer: vi.fn() },
  exitSurveyApi: { current: vi.fn(), shown: vi.fn(), dismiss: vi.fn(), answer: vi.fn() },
  transactionsApi: { quickSort: vi.fn() },
  categoriesApi: { list: vi.fn().mockResolvedValue([]) },
}));

const ME = 'a@example.com';
const checklist = (done: number) => ({ items: [], completedCount: done, totalCount: 6 }) as never;
const quickSort = (questions: number) => ({
  questions: Array.from({ length: questions }, (_, i) => ({
    id: `q${i}`, anchorTransactionId: `t${i}`, kind: 'SHOP', payee: `SHOP ${i}`, payments: 1, total: 100, latestDate: '2026-12-01',
    largeOneOff: false, currentCategory: null, answers: ['Groceries'], samples: [],
  })),
  waitingTotal: questions * 100, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] },
}) as never;
const LIMITED = { statementCount: 1, accountCount: 1, historyMonthCount: 1, limitedHistoryMonthFloor: 3 };

function show({ email = ME, limited = LIMITED as typeof LIMITED | null, client = new QueryClient({ defaultOptions: { queries: { retry: false } } }) } = {}) {
  return render(<QueryClientProvider client={client}><MemoryRouter><NoticeSlot accountEmail={email} limitedHistory={limited} /></MemoryRouter></QueryClientProvider>);
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const shown = () => [...document.querySelectorAll<HTMLElement>('[data-notice]')].filter((n) => !n.hidden).map((n) => n.dataset.notice);

describe('NoticeSlot', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(onboardingApi.getChecklist).mockReset().mockResolvedValue(checklist(2));
    vi.mocked(activationApi.question).mockReset().mockResolvedValue(null as never);
    vi.mocked(transactionsApi.quickSort).mockReset().mockResolvedValue(quickSort(2));
    vi.mocked(exitSurveyApi.current).mockReset().mockResolvedValue(null);
    vi.mocked(exitSurveyApi.shown).mockReset().mockResolvedValue(undefined);
    vi.mocked(exitSurveyApi.dismiss).mockReset().mockResolvedValue(undefined);
  });

  it('shows one notice with "1 of 3" and Next, which goes round', async () => {
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['quickSort']);
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['limitedHistory']);
    expect(screen.getByText(/Based on 1 statement across 1 account and 1 month of activity/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['gettingStarted']);
  });

  it('closes over a moment when the last notice is gone, then takes no room', async () => {
    vi.mocked(onboardingApi.getChecklist).mockResolvedValue(checklist(6));
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(quickSort(0));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = (limited: typeof LIMITED | null) => (
      <QueryClientProvider client={client}><MemoryRouter><NoticeSlot accountEmail={ME} limitedHistory={limited} /></MemoryRouter></QueryClientProvider>);
    const { rerender } = render(page(LIMITED));
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
    const slot = document.querySelector('.notice-slot')!;
    rerender(page(null));
    expect(slot).toHaveClass('is-closing');
    expect(slot).not.toHaveAttribute('hidden');
    await waitFor(() => expect(slot).toHaveAttribute('hidden'));
  });

  it('gives a single notice no count and no Next', async () => {
    vi.mocked(onboardingApi.getChecklist).mockResolvedValue(checklist(6));
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(quickSort(0));
    show();
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
    expect(screen.queryByText(/1 of/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });

  it('waits to know what there is, so one notice is never swapped for another', async () => {
    let answer = (_: unknown) => {};
    vi.mocked(transactionsApi.quickSort).mockReturnValue(new Promise((r) => { answer = r; }) as never);
    vi.mocked(onboardingApi.getChecklist).mockResolvedValue(checklist(6));
    show();
    await settle();
    expect(shown()).toEqual([]);
    await act(async () => { answer(quickSort(2)); });
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
  });

  it('carries on when one of them cannot be loaded', async () => {
    vi.mocked(onboardingApi.getChecklist).mockRejectedValue(new Error('down'));
    vi.mocked(transactionsApi.quickSort).mockRejectedValue(new Error('down'));
    vi.mocked(activationApi.question).mockRejectedValue(new Error('down'));
    vi.mocked(exitSurveyApi.current).mockRejectedValue(new Error('down'));
    show();
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
  });

  it('leaves nothing on the page when there is nothing to say', async () => {
    vi.mocked(onboardingApi.getChecklist).mockResolvedValue(checklist(6));
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(quickSort(0));
    show({ limited: null });
    await settle();
    expect(shown()).toEqual([]);
    expect(screen.queryByRole('region', { name: 'Notice' })).toBeNull();
  });

  it('moves a notice left unanswered on three separate days to the back', async () => {
    writeSeen(ME, { gettingStarted: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    show();
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
    // Saved by an effect, which can run just after the notice is on the page.
    await waitFor(() => expect(readSeen(ME).quickSort).toEqual([localDateKey(new Date())]));
  });

  it("does not hide one person's notice because of another's", async () => {
    writeSeen('b@example.com', { gettingStarted: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    cleanup();
    show({ email: 'b@example.com' });
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
  });

  it('puts the exit question first, counts it as seen, and "Not now" gives the place to the next notice', async () => {
    vi.mocked(exitSurveyApi.current).mockResolvedValue({ id: 's1', planCode: 'PLUS', showing: 1 });
    show();
    await waitFor(() => expect(shown()).toEqual(['exitSurvey']));
    expect(screen.getByText('1 of 4')).toBeInTheDocument();
    // Sent by an effect, which can run just after the card is on the page.
    await waitFor(() => expect(exitSurveyApi.shown).toHaveBeenCalledWith('s1', 1));
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(exitSurveyApi.dismiss).toHaveBeenCalledWith('s1', 1);
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
  });

  it('does not count the exit question as seen while another notice is in front of it', async () => {
    writeSeen(ME, { exitSurvey: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    vi.mocked(exitSurveyApi.current).mockResolvedValue({ id: 's1', planCode: 'PLUS', showing: 1 });
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    await settle();
    expect(exitSurveyApi.shown).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
    expect(exitSurveyApi.shown).toHaveBeenCalledTimes(1);
  });

  // The plan ends while another notice is being read.
  it('leaves the notice on screen alone when the exit question turns up later, and asks it after Next', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    show({ client });
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    vi.mocked(exitSurveyApi.current).mockResolvedValue({ id: 's1', planCode: 'PLUS', showing: 1 });
    await act(async () => { await client.invalidateQueries({ queryKey: ['entitlements'] }); });
    expect(await screen.findByText('2 of 4')).toBeInTheDocument();
    expect(shown()).toEqual(['gettingStarted']);
    expect(exitSurveyApi.shown).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
  });

  it('does not bring back a notice reached with Next once it has gone and another is being read', async () => {
    writeSeen(ME, { exitSurvey: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    const exit = { id: 's1', planCode: 'PLUS', showing: 1 };
    vi.mocked(exitSurveyApi.current).mockResolvedValue(exit);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ask = (answer: typeof exit | null) => act(async () => {
      vi.mocked(exitSurveyApi.current).mockResolvedValue(answer);
      await client.invalidateQueries({ queryKey: ['entitlements'] });
    });
    show({ client });
    await screen.findByText('1 of 4');
    for (let i = 0; i < 3; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
    await ask(null);
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    await ask({ ...exit, showing: 2 });
    expect(await screen.findByText('1 of 4')).toBeInTheDocument();
    expect(shown()).toEqual(['gettingStarted']);
  });

  it('keeps a half-written exit comment while the customer looks at another notice', async () => {
    vi.mocked(exitSurveyApi.current).mockResolvedValue({ id: 's1', planCode: 'PLUS', showing: 1 });
    show({ limited: null });
    await waitFor(() => expect(shown()).toEqual(['exitSurvey']));
    await userEvent.click(screen.getByLabelText('Other'));
    await userEvent.type(screen.getByRole('textbox'), 'Half a thou');
    for (let i = 0; i < 3; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
    expect(screen.getByRole('textbox')).toHaveValue('Half a thou');
    expect(exitSurveyApi.shown).toHaveBeenCalledTimes(1);
  });

  it('moves on to the next notice once one is dealt with', async () => {
    vi.mocked(onboardingApi.getChecklist).mockResolvedValue(checklist(6));
    show();
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
    expect(readSeen(ME).quickSort).toBeUndefined();
  });
});
