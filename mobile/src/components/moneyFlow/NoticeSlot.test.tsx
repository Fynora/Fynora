import { useEffect } from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { activationApi, exitSurveyApi, onboardingApi, transactionsApi } from '../../api/endpoints';
import { readSeen, writeSeen } from '../../lib/noticeQueue';
import { localDateKey } from '../../lib/dashboardQuickSort';
import { NoticeSlot } from './NoticeSlot';

jest.mock('../../api/endpoints', () => ({
  onboardingApi: { getChecklist: jest.fn() },
  activationApi: { question: jest.fn(), answer: jest.fn() },
  exitSurveyApi: { current: jest.fn(), shown: jest.fn(), dismiss: jest.fn(), answer: jest.fn() },
  transactionsApi: { quickSort: jest.fn() },
  categoriesApi: { list: jest.fn().mockResolvedValue([]) },
  peopleApi: {},
}));
const checklistApi = onboardingApi.getChecklist as jest.Mock;
const question = activationApi.question as jest.Mock;
const exitApi = exitSurveyApi as jest.Mocked<typeof exitSurveyApi>;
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
    <NoticeSlot accountEmail={email} limitedHistory={limited} onOpenFull={() => {}} onSeeAll={() => {}} onWriting={() => {}} onSent={() => {}} />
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
  exitApi.current.mockReset().mockResolvedValue(null);
  exitApi.shown.mockReset().mockResolvedValue(undefined);
  exitApi.dismiss.mockReset().mockResolvedValue(undefined);
  exitApi.answer.mockReset().mockResolvedValue(undefined);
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
    exitApi.current.mockRejectedValue(new Error('down'));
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

  const EXIT = { id: 's1', planCode: 'PLUS', showing: 1 };

  it('puts the exit question first, counts it as seen, and "Not now" gives the place to the next notice', async () => {
    exitApi.current.mockResolvedValue(EXIT);
    show();
    await waitFor(() => expect(shown()).toEqual(['exitSurvey']));
    expect(screen.getByText('1 of 4')).toBeOnTheScreen();
    expect(exitApi.shown).toHaveBeenCalledWith('s1', 1);
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(exitApi.dismiss).toHaveBeenCalledWith('s1', 1);
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
  });

  it('does not count the exit question as seen until it is the one on screen', async () => {
    await writeSeen(ME, { exitSurvey: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    exitApi.current.mockResolvedValue(EXIT);
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    await settle();
    expect(exitApi.shown).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
    await waitFor(() => expect(exitApi.shown).toHaveBeenCalledTimes(1));
  });

  // The plan ends, or the phone reconnects, while another notice is being read.
  it('leaves the notice on screen alone when the exit question turns up later, and asks it after Next', async () => {
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    exitApi.current.mockResolvedValue(EXIT);
    await act(async () => { await client.invalidateQueries({ queryKey: ['entitlements'] }); });
    expect(await screen.findByText('2 of 4')).toBeOnTheScreen();
    expect(shown()).toEqual(['gettingStarted']);
    expect(exitApi.shown).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
  });

  it('does not bring back a notice reached with Next once it has gone and another is being read', async () => {
    await writeSeen(ME, { exitSurvey: ['2026-12-01', '2026-12-05', '2026-12-09'] });
    exitApi.current.mockResolvedValue(EXIT);
    const ask = (answer: typeof EXIT | null) => act(async () => {
      exitApi.current.mockResolvedValue(answer);
      await client.invalidateQueries({ queryKey: ['entitlements'] });
    });
    show();
    await screen.findByText('1 of 4');
    for (let i = 0; i < 3; i++) fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toEqual(['exitSurvey']);
    await ask(null);
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    await ask({ ...EXIT, showing: 2 });
    expect(await screen.findByText('1 of 4')).toBeOnTheScreen();
    expect(shown()).toEqual(['gettingStarted']);
  });

  it('puts the exit question first on the next visit to the tab', async () => {
    let visitAgain = () => {};
    const navigation = jest.requireMock('@react-navigation/native') as { useFocusEffect: (effect: () => void) => void };
    const focus = jest.spyOn(navigation, 'useFocusEffect').mockImplementation((effect) => {
      visitAgain = effect;
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(effect, []);
    });
    show();
    await waitFor(() => expect(shown()).toEqual(['gettingStarted']));
    exitApi.current.mockResolvedValue(EXIT);
    await act(async () => { await client.invalidateQueries({ queryKey: ['entitlements'] }); });
    await screen.findByText('2 of 4');
    act(() => visitAgain());
    await waitFor(() => expect(shown()).toEqual(['exitSurvey']));
    focus.mockRestore();
  });

  it('does not wait for the exit question without a connection', async () => {
    onlineManager.setOnline(false);
    try {
      show();
      await waitFor(() => expect(shown()).toEqual(['quickSort']));
    } finally { onlineManager.setOnline(true); }
  });

  it('closes the keyboard when Next hides the form being written in, and keeps the words', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    exitApi.current.mockResolvedValue(EXIT);
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    fireEvent.changeText(screen.getByLabelText("Anything else you'd like us to know? Optional"), 'Test words');
    for (let i = 0; i < 4; i++) fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(dismiss).toHaveBeenCalled();
    expect(shown()).toEqual(['exitSurvey']);
    expect(screen.getByDisplayValue('Test words')).toBeOnTheScreen();
    dismiss.mockRestore();
  });
});
