import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PassAnswerScreen } from '../screens/PassAnswerScreen';
import { AnswerFirst, PassForImport } from './PassImport';
import { passApi, type MyPasses, type PassAnswer, type PassAnswerDetail } from '../api/endpoints';
import { expectSkeletonNotSpinner, never } from '../test/loadingStates';

jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../api/endpoints', () => ({ passApi: { mine: jest.fn(), answer: jest.fn() } }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

const CATEGORY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const DETAIL: PassAnswerDetail = {
  certain: true, amount: 6240, categoryName: null, categoryId: null, count: 78, sharePct: 18, totalSpent: 34600,
  payments: 112, largest: 18000, largestOn: '2026-11-03',
};
const READY: PassAnswer = {
  state: 'READY', question: 'SMALL_PAYMENTS', answer: DETAIL, from: '2026-11-01', to: '2026-11-30',
  plusUntil: '2027-01-23', plusWaiting: false, plusGiven: true, statementImportIds: ['i1'],
};
const RECEIVED = { question: 'SMALL_PAYMENTS' as const, senderFirstName: 'Asha', friendDays: 30, senderDays: 30, used: false };
const MINE = { enabled: true, canSend: false, blockedReason: 'STATEMENT', received: RECEIVED } as unknown as MyPasses;
const api = jest.mocked(passApi);

function show(node: ReactElement, staleTime = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}
const answers = (over: Partial<PassAnswer>, detail: Partial<PassAnswerDetail> = {}) =>
  api.answer.mockResolvedValue({ ...READY, answer: { ...DETAIL, ...detail }, ...over });
const heading = (name: string) => screen.findByRole('header', { name });
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  api.mine.mockReset().mockResolvedValue(MINE);
  api.answer.mockReset();
  answers({});
});

describe('the answer', () => {
  it('shows small payments, their share and the dates they come from', async () => {
    show(<PassAnswerScreen />);
    expect(await heading('Here is your answer')).toBeOnTheScreen();
    expect(screen.getByText('₹6,240')).toBeOnTheScreen();
    expect(screen.getByText('78 payments under ₹200.')).toBeOnTheScreen();
    expect(screen.getByText('18% of the ₹34,600 you spent')).toBeOnTheScreen();
    expect(screen.getByText('In this statement, 1 to 30 November 2026.')).toBeOnTheScreen();
    expect(screen.getByText('Fynora sorts payments by name and can get some wrong.')).toBeOnTheScreen();
    expect(await screen.findByText("You have Plus until 23 January. Free, from Asha's pass. Nothing to cancel.")).toBeOnTheScreen();
    press('See the whole statement');
    expect(mockNavigate).toHaveBeenCalledWith('Transactions', { filters: {
      dateFrom: '2026-11-01', dateTo: '2026-11-30', label: '1 to 30 November 2026', nonce: expect.any(Number),
    } });
  });

  it('names the category and leads to exactly its payments', async () => {
    answers({ question: 'WHERE_IT_WENT' }, { categoryName: 'Rent', categoryId: CATEGORY, amount: 18000, count: 1, sharePct: 52 });
    show(<PassAnswerScreen />);
    expect(await screen.findByText('Rent')).toBeOnTheScreen();
    expect(screen.getByText('₹18,000 in 1 payment.')).toBeOnTheScreen();
    press('See these payments');
    expect(mockNavigate).toHaveBeenCalledWith('Transactions', { filters: {
      categoryId: CATEGORY, categoryName: 'Rent', dateFrom: '2026-11-01', dateTo: '2026-11-30',
      label: 'Rent, 1 to 30 November 2026', nonce: expect.any(Number),
    } });
  });

  it('never prints a share of 0%', async () => {
    answers({ question: 'EATING_OUT' }, { categoryName: 'Dining', categoryId: CATEGORY, amount: 90, count: 1, sharePct: 0.3 });
    show(<PassAnswerScreen />);
    expect(await screen.findByText('Less than 1% of the ₹34,600 you spent')).toBeOnTheScreen();
    expect(screen.getByText('1 order or meal.')).toBeOnTheScreen();
  });

  it.each([
    ['SMALL_PAYMENTS', 'It has too few small payments to say.'],
    ['WHERE_IT_WENT', 'We could not sort enough of its payments.'],
    ['EATING_OUT', 'We found too few meals and orders to say.'],
  ] as const)('gives no figure as the answer when %s is not certain', async (question, reason) => {
    answers({ question }, { certain: false, amount: null, count: 0, sharePct: null });
    show(<PassAnswerScreen />);
    expect(await heading("This statement can't answer that well")).toBeOnTheScreen();
    expect(screen.getByText(`${reason} Here is what we know for certain.`)).toBeOnTheScreen();
    expect(screen.getByText('You spent')).toBeOnTheScreen();
    expect(screen.getByText('₹34,600')).toBeOnTheScreen();
    expect(screen.getByText('112 payments. The largest was ₹18,000 on 3 November.')).toBeOnTheScreen();
    expect(screen.queryByText(/% of the/)).toBeNull();
  });

  it('copes with a statement that has no spending', async () => {
    answers({ from: null, to: null }, { certain: false, amount: null, count: 0, sharePct: null, totalSpent: 0, payments: 0, largest: null, largestOn: null });
    show(<PassAnswerScreen />);
    expect(await screen.findByText('₹0')).toBeOnTheScreen();
    expect(screen.getByText('No payments out in this statement.')).toBeOnTheScreen();
    expect(screen.queryByText(/In this statement,/)).toBeNull();
    press('See the whole statement');
    expect(mockNavigate).toHaveBeenCalledWith('Transactions', { everything: expect.any(Number) });
  });

  it('says the days are waiting for someone already on Plus, and nothing when none were given', async () => {
    answers({ plusUntil: null, plusWaiting: true });
    const view = show(<PassAnswerScreen />);
    expect(await screen.findByText(/Your free days of Plus start when your current plan ends/)).toBeOnTheScreen();
    view.unmount();
    answers({ plusUntil: null, plusGiven: false });
    show(<PassAnswerScreen />);
    await screen.findByText('₹6,240');
    expect(screen.queryByText(/Plus/)).toBeNull();
  });

  it.each([
    ['SEALED', 'Your question is still sealed', 'Add a statement', ['Import']],
    ['NO_PASS', "You don't have a pass yet", 'Go to Refer and earn', ['More', { screen: 'Referrals', initial: false }]],
    ['REMOVED', 'This answer is gone', 'See your transactions', ['Transactions', { everything: expect.any(Number) }]],
  ] as const)('%s leads somewhere useful', async (state, title, button, to) => {
    api.answer.mockResolvedValue({ ...READY, state, answer: null });
    show(<PassAnswerScreen />);
    expect(await heading(title)).toBeOnTheScreen();
    press(button);
    expect(mockNavigate).toHaveBeenCalledWith(...to);
  });

  it('is worked out again on every visit, so a payment put right shows at once', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    const page = <QueryClientProvider client={client}><PassAnswerScreen /></QueryClientProvider>;
    const first = render(page);
    await screen.findByText('₹6,240');
    first.unmount();
    answers({}, { amount: 6100 });
    render(page);
    expect(await screen.findByText('₹6,100')).toBeOnTheScreen();
  });

  it('shows placeholders while it loads', () => {
    api.answer.mockReturnValue(never());
    show(<PassAnswerScreen />);
    expectSkeletonNotSpinner();
  });

  it('offers to try again when it cannot be loaded', async () => {
    api.answer.mockRejectedValueOnce(new Error('offline'));
    show(<PassAnswerScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('₹6,240')).toBeOnTheScreen();
  });
});

describe('after saving the first statement', () => {
  const normal = <Text>Import details</Text>;

  it.each([false, true])('shows the answer first, with the import details one tap away (pass already used: %s)', async (used) => {
    // Saving is what uses the pass, so the server may already call it used.
    api.mine.mockResolvedValue({ ...MINE, received: { ...RECEIVED, used } });
    show(<AnswerFirst saved={['i1']}>{normal}</AnswerFirst>);
    expect(await screen.findByText('₹6,240')).toBeOnTheScreen();
    expect(screen.queryByText('Import details')).toBeNull();
    press('See import details');
    expect(screen.getByText('Import details')).toBeOnTheScreen();
  });

  it.each([
    ['no pass was opened', () => { api.mine.mockResolvedValue({ ...MINE, received: null }); }],
    ['the answer came from an earlier statement', () => {
      api.mine.mockResolvedValue({ ...MINE, received: { ...RECEIVED, used: true } });
      answers({ statementImportIds: ['i0'] });
    }],
    ['passes cannot be loaded', () => { api.mine.mockRejectedValue(new Error('offline')); }],
    ['the answer cannot be loaded', () => { api.answer.mockRejectedValue(new Error('offline')); }],
    ['nothing was saved', () => { answers({ state: 'SEALED', answer: null }); }],
  ])('shows the usual result when %s', async (_why, arrange) => {
    arrange();
    show(<AnswerFirst saved={['i1']}>{normal}</AnswerFirst>);
    expect(await screen.findByText('Import details')).toBeOnTheScreen();
    expect(screen.queryByText('Here is your answer')).toBeNull();
  });

  it.each([
    ['the answer', () => { api.answer.mockReturnValue(new Promise(() => {})); }],
    ['the pass', () => { api.mine.mockReturnValue(new Promise(() => {})); }],
  ])('never traps the import details behind %s', async (_what, arrange) => {
    arrange();
    show(<AnswerFirst saved={['i1']}>{normal}</AnswerFirst>);
    fireEvent.press(await screen.findByRole('button', { name: 'See import details' }));
    expect(screen.getByText('Import details')).toBeOnTheScreen();
  });
});

describe('on the import screen', () => {
  it('keeps the question in sight, and says a check by a person costs them nothing', async () => {
    show(<PassForImport />);
    expect(await screen.findByText('Your question from Asha is still sealed')).toBeOnTheScreen();
    expect(screen.getByText('How much do small payments add up to?')).toBeOnTheScreen();
    expect(screen.getByText(/up to 48 hours/)).toBeOnTheScreen();
  });

  it('offers somewhere to type a code only before the first statement, and only while passes are on', async () => {
    api.mine.mockResolvedValue({ ...MINE, received: null });
    const first = show(<PassForImport />);
    fireEvent.press(await screen.findByRole('button', { name: 'Have a pass from a friend?' }));
    expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'Referrals', initial: false });
    first.unmount();
    for (const passes of [{ ...MINE, received: null, blockedReason: null }, { ...MINE, received: null, enabled: false },
      { ...MINE, received: { ...RECEIVED, used: true } }]) {
      api.mine.mockReset().mockResolvedValue(passes as MyPasses);
      const view = show(<PassForImport />);
      await waitFor(() => expect(api.mine).toHaveBeenCalled());
      await act(async () => {});
      expect(view.toJSON()).toBeNull();
      view.unmount();
    }
  });
});
