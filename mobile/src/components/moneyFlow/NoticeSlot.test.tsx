import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { activationApi, onboardingApi, transactionsApi } from '../../api/endpoints';
import { readSeen, writeSeen } from '../../lib/noticeQueue';
import { localDateKey } from '../../lib/dashboardQuickSort';
import { NoticeSlot } from './NoticeSlot';

jest.mock('../../api/endpoints', () => ({
  onboardingApi: { getChecklist: jest.fn() },
  activationApi: { question: jest.fn(), answer: jest.fn() },
  transactionsApi: { quickSort: jest.fn() },
  categoriesApi: { list: jest.fn().mockResolvedValue([]) },
  peopleApi: {},
}));
const checklistApi = onboardingApi.getChecklist as jest.Mock;
const question = activationApi.question as jest.Mock;
const quickSortApi = transactionsApi.quickSort as jest.Mock;

const ME = 'a@example.com';
const checklist = (done: number) => ({ items: [], completedCount: done, totalCount: 6 });
const quickSort = (questions: number) => ({
  questions: Array.from({ length: questions }, (_, i) => ({
    id: `q${i}`, anchorTransactionId: `t${i}`, kind: 'SHOP', payee: `SHOP ${i}`, payments: 1, total: 100, latestDate: '2026-12-01',
    largeOneOff: false, currentCategory: null, answers: ['Groceries'], samples: [],
  })),
  waitingTotal: questions * 100, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] },
});
const LIMITED = { statementCount: 1, accountCount: 1, historyMonthCount: 1, limitedHistoryMonthFloor: 3 };

let client: QueryClient;
const page = (limited: typeof LIMITED | null, email = ME) => (
  <QueryClientProvider client={client}>
    <NoticeSlot accountEmail={email} limitedHistory={limited} onOpenFull={() => {}} onSeeAll={() => {}} />
  </QueryClientProvider>
);
const show = ({ email = ME, limited = LIMITED as typeof LIMITED | null } = {}) => render(page(limited, email));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const shown = () => screen.queryAllByTestId(/^notice-/).map((n) => String(n.props.testID).replace('notice-', ''));

let stored: Record<string, string>;
beforeEach(() => {
  stored = {};
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (k) => stored[k] ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (k, v) => { stored[k] = v; });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  checklistApi.mockReset().mockResolvedValue(checklist(2));
  question.mockReset().mockResolvedValue(null);
  quickSortApi.mockReset().mockResolvedValue(quickSort(2));
});

describe('NoticeSlot', () => {
  it('shows one notice with "1 of 3" and Next, which goes round', async () => {
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    expect(screen.getByText('1 of 3')).toBeOnTheScreen();
    const next = () => fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    next();
    expect(shown()).toEqual(['quickSort']);
    expect(screen.getByText('2 of 3')).toBeOnTheScreen();
    next();
    expect(shown()).toEqual(['limitedHistory']);
    expect(screen.getByText(/Based on 1 statement across 1 account and 1 month of activity/)).toBeOnTheScreen();
    next();
    expect(shown()).toEqual(['gettingStarted']);
  });

  it('gives a single notice no count and no Next, and takes no room once it is gone', async () => {
    checklistApi.mockResolvedValue(checklist(6));
    quickSortApi.mockResolvedValue(quickSort(0));
    const { rerender } = show();
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
    expect(screen.queryByText(/1 of/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    rerender(page(null));
    expect(screen.getByTestId('dashboard-notice', { includeHiddenElements: true })).not.toHaveStyle({ display: 'none' });
    await waitFor(() => expect(screen.getByTestId('dashboard-notice', { includeHiddenElements: true })).toHaveStyle({ display: 'none' }));
  });

  it('waits to know what there is, so one notice is never swapped for another', async () => {
    let answer = (_: unknown) => {};
    quickSortApi.mockReturnValue(new Promise((r) => { answer = r; }));
    checklistApi.mockResolvedValue(checklist(6));
    show();
    await settle();
    expect(shown()).toEqual([]);
    await act(async () => { answer(quickSort(2)); });
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
  });

  it('carries on when one of them cannot be loaded', async () => {
    checklistApi.mockRejectedValue(new Error('down'));
    quickSortApi.mockRejectedValue(new Error('down'));
    question.mockRejectedValue(new Error('down'));
    show();
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
  });

  it('moves a notice left unanswered on three separate days to the back, for that person only', async () => {
    await writeSeen(ME, { gettingStarted: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    show();
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
    await waitFor(async () => expect((await readSeen(ME)).quickSort).toEqual([localDateKey(new Date())]));
    screen.unmount();
    show({ email: 'b@example.com' });
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
  });

  it('moves on to the next notice once one is dealt with', async () => {
    checklistApi.mockResolvedValue(checklist(6));
    show();
    await waitFor(() => expect(shown()).toEqual(['quickSort']));
    await settle();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(shown()).toEqual(['limitedHistory']));
    await waitFor(async () => expect((await readSeen(ME)).quickSort).toBeUndefined());
  });
});
