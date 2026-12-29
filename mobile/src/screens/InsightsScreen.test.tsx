import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useNavigation, useScrollToTop } from '@react-navigation/native';
import { trackFunnel } from '../lib/trackFunnel';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { trackNavigation } from '../lib/trackNavigation';
import { InsightsScreen } from './InsightsScreen';
import { fynPlan } from '../test/fynOn';
import { expectHaptics, resetHapticCalls } from '../test/haptics';
import {
  accountsApi, aiInsightsApi, dashboardApi, entitlementsApi, inflowApi, insightsApi, onboardingApi, peopleApi, recurringApi, reportsApi, usageApi,
  type InsightsPage, type LookAtServerRow, type RecurringItem,
} from '../api/endpoints';

// Every name and amount here is invented.

jest.mock('../api/endpoints', () => ({
  insightsApi: {
    page: jest.fn(), acknowledgements: jest.fn(), acknowledge: jest.fn(), undoAcknowledge: jest.fn(), saveRow: jest.fn(), unsaveRow: jest.fn(),
  },
  aiInsightsApi: { lookAt: jest.fn(), answer: jest.fn() },
  recurringApi: { list: jest.fn(), dismiss: jest.fn(), categorize: jest.fn() },
  reportsApi: { availableMonths: jest.fn() },
  accountsApi: { list: jest.fn() },
  dashboardApi: { summary: jest.fn() },
  entitlementsApi: { mine: jest.fn().mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: {} }) },
  categoriesApi: { list: jest.fn().mockResolvedValue([]) },
  usageApi: { recordView: jest.fn().mockResolvedValue(undefined) },
  peopleApi: { suggestions: jest.fn(), list: jest.fn(), uploadNews: jest.fn() },
  inflowApi: { kinds: jest.fn(), setChoice: jest.fn() },
  transactionsApi: { search: jest.fn(), updateCategory: jest.fn() },
  onboardingApi: { getChecklist: jest.fn(), completeChecklistItem: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../lib/trackFunnel', () => ({ trackFunnel: jest.fn() }));
// The UPI request names the user; the screen sits inside AuthProvider in the app.
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));

const insights = insightsApi as jest.Mocked<typeof insightsApi>;
const recurring = recurringApi as jest.Mocked<typeof recurringApi>;
const people = peopleApi as jest.Mocked<typeof peopleApi>;
const ai = aiInsightsApi as jest.Mocked<typeof aiInsightsApi>;
const summary = dashboardApi.summary as jest.Mock;
let navigate: jest.Mock;

const HEAD = 'September cost ₹8,000 more than usual.';
function month(over: Partial<InsightsPage> = {}): InsightsPage {
  return {
    state: 'COMPARE', month: '2026-09', headline: HEAD, headlineReason: null, total: 48000, fullMonth: null, fullMonthNote: null,
    coveredFrom: '2026-09-01', coveredThrough: '2026-09-30', missingStatements: null,
    comparison: {
      months: ['2026-08'], averageLabel: 'August', average: 40000, current: 48000, difference: 8000, cardBillsNote: null, steps: [], everythingElse: 0,
    },
    smallPayments: null, moneyBack: [], stoodOut: [], questions: [], aiAnswers: false, ...over,
  };
}
const AUGUST = month({ month: '2026-08', headline: 'August cost ₹2,000 less than usual.', coveredFrom: '2026-08-01', coveredThrough: '2026-08-31' });
const FEE = {
  kind: 'bank-charge', key: 'BANK_CHARGE|fee', ackKind: 'BANK_CHARGE', ackItemKey: 'fee', title: 'Your bank took ₹590 in charges.',
  detail: 'One charge.', payments: [], month: null, total: null, count: null, cardName: null, cardLast4: null, people: null, recurring: null,
  merchant: null, category: null, latestAmount: null, latestDate: null, current: null, priorAverage: null, whyAvailable: null,
} as LookAtServerRow;
const TV: RecurringItem = {
  merchant: 'sample tv', label: 'Monthly', averageAmount: 649, occurrences: 8, lastDate: '2098-12-20', nextEstimate: '2099-01-20', state: 'ANSWERED', answer: 'Subscriptions',
};

let client: QueryClient;
afterEach(() => client.clear());
function renderScreen() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><InsightsScreen /></QueryClientProvider>);
}
const titles = () => screen.getAllByRole('header').map((h) => ([] as unknown[]).concat(h.props.children).join(''));
async function pick(from: string, to: string) {
  fireEvent.press(await screen.findByRole('button', { name: `Change month, currently ${from}` }));
  fireEvent.press(await screen.findByText(to));
}

beforeEach(() => {
  jest.clearAllMocks();
  navigate = (useNavigation() as unknown as { navigate: jest.Mock }).navigate;
  insights.page.mockReset().mockImplementation((m) => Promise.resolve(m === '2026-08' ? AUGUST : month()));
  insights.acknowledgements.mockReset().mockResolvedValue([]);
  insights.acknowledge.mockReset().mockResolvedValue(undefined);
  ai.lookAt.mockReset().mockResolvedValue({ rows: [FEE], orderedByAi: false });
  recurring.list.mockReset().mockResolvedValue([TV]);
  recurring.dismiss.mockReset().mockResolvedValue(undefined);
  summary.mockReset().mockResolvedValue({ categorizationConfidenceScore: null });
  (reportsApi.availableMonths as jest.Mock).mockReset().mockResolvedValue(['2026-08', '2026-09']);
  (accountsApi.list as jest.Mock).mockReset().mockResolvedValue([{ id: 'a1', lastStatementPeriodEnd: '2026-09-30' }]);
  (onboardingApi.getChecklist as jest.Mock).mockReset().mockResolvedValue({ items: [], completedCount: 0, totalCount: 6 });
  (inflowApi.kinds as jest.Mock).mockReset().mockResolvedValue([]);
  people.suggestions.mockReset().mockResolvedValue({ items: [], expected: [] });
  people.list.mockReset().mockResolvedValue([]);
  people.uploadNews.mockReset().mockResolvedValue(null);
});

describe('Ask Fyn', () => {
  const plan = (on: boolean) => jest.mocked(entitlementsApi.mine).mockResolvedValue(fynPlan(on));
  it('opens in one tap, on the month that is showing', async () => {
    plan(true);
    renderScreen();
    await pick('September 2026', 'August 2026');
    await screen.findByText(AUGUST.headline);
    fireEvent.press(screen.getByRole('button', { name: 'Ask Fyn' }));
    expect(navigate).toHaveBeenLastCalledWith('Fyn', { ask: undefined, place: { screen: 'insights', month: '2026-08' }, nonce: expect.any(Number) });
    expect(screen.getByRole('button', { name: 'Settings' })).toBeOnTheScreen();
  });
  it('is not there while it is off', async () => {
    plan(false);
    renderScreen();
    await screen.findByText(HEAD);
    expect(screen.queryByRole('button', { name: 'Ask Fyn' })).toBeNull();
  });
});

describe('the sections', () => {
  const small = { count: 31, total: 2480, headline: '31 small payments added up to ₹2,480.', detail: 'Each was under ₹200.', rows: [{ name: 'Tea Point', amount: 880, count: 11 }] };

  it('draws every section it was sent, in order', async () => {
    insights.page.mockResolvedValue(month({
      stoodOut: ['Your biggest day was 12 Sep.'], smallPayments: small,
      moneyBack: [{ headline: 'Sample Shop sent back ₹500.', dates: 'Paid 2 Sep, back 9 Sep.', effect: 'It is taken off Shopping.' }],
      questions: [{ id: 'MOST_GO', question: 'Where did most go?', answer: 'Rent, ₹18,000.' }],
    }));
    people.uploadNews.mockResolvedValue({
      uploadKey: 'upload-1', uploadedAt: '2026-10-02T10:00:00Z', from: '2026-09-01', to: '2026-09-30',
      linked: [{ billId: 'b1', billLabel: 'Rent', billDate: '2026-09-01', shares: 1, amount: 7500 }], toAnswer: 0, missing: [],
    });
    people.list.mockResolvedValue([{ personKey: 'vpa:friend.k', label: 'Friend K', owedToUser: 500, since: '2026-08-03', family: false }]);
    renderScreen();
    await screen.findByText('Friend K');
    await screen.findByText('From your latest upload');
    await screen.findByText('Your bank took ₹590 in charges.');
    await screen.findByText('Still to go out');
    expect(titles()).toEqual([
      'Insights', HEAD, 'What stood out', 'Worth a look', 'Your bank took ₹590 in charges.', small.headline, 'From your latest upload',
      'Sample Shop sent back ₹500.', 'Ask about September', 'Still to go out', 'With people', 'Owed to you',
    ]);
    fireEvent.press(screen.getByRole('button', { name: 'Friend K owes you ₹500' }));
    // initial: false keeps the More menu underneath, so Back has somewhere to go.
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'Person', params: { personKey: 'vpa:friend.k' }, initial: false });
  });

  it('lets a question be answered by AI when the page says so', async () => {
    insights.page.mockResolvedValue(month({ questions: [{ id: 'MOST_GO', question: 'Where did most go?', answer: 'Rent.' }], aiAnswers: true }));
    ai.answer.mockResolvedValue({ status: 'ready', text: 'Most went on rent.', writtenByAi: true, answer: 'Rent.' });
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Where did most go?' }));
    expect(await screen.findByText('Most went on rent.')).toBeOnTheScreen();
    expect(ai.answer).toHaveBeenCalledWith('2026-09', 'MOST_GO');
  });

  it('leaves out every section with nothing to say', async () => {
    ai.lookAt.mockResolvedValue({ rows: [], orderedByAi: false });
    recurring.list.mockResolvedValue([]);
    renderScreen();
    await screen.findByText(HEAD);
    await waitFor(() => expect(titles()).toEqual(['Insights', HEAD]), { timeout: 5000 });
  });

  it('gives the first month its own sections', async () => {
    insights.page.mockResolvedValue(month({ state: 'FIRST', comparison: null, headline: 'Most of September went on rent.', smallPayments: small }));
    renderScreen();
    expect(await screen.findByText('Add another month to compare')).toBeOnTheScreen();
    expect(screen.getByText(/Accounts you have not added are not included\.$/)).toBeOnTheScreen();
    // They are inside the headline card for a first month, not a section of their own.
    expect(screen.queryByText(small.headline)).toBeNull();
    expect(screen.getByText('One dot is one payment')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Import a statement' }));
    expect(navigate).toHaveBeenCalledWith('Import');
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
    expect(trackFunnel).toHaveBeenCalledWith('INSIGHTS_IMPORT_TAPPED');
  });

  it('asks a person with no statements to add one, with no month to pick', async () => {
    insights.page.mockResolvedValue(month({
      state: 'EMPTY', month: null, comparison: null, headline: 'Add a statement to see your month.', coveredFrom: null, coveredThrough: null,
    }));
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Import a statement' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Change month/ })).toBeNull();
  });

  it('names statements that are missing', async () => {
    insights.page.mockResolvedValue(month({ missingStatements: 'Sample Bank has no statement for 20 to 30 Sep.' }));
    renderScreen();
    expect(await screen.findByText('Sample Bank has no statement for 20 to 30 Sep.')).toBeOnTheScreen();
  });
});

describe('each section by itself', () => {
  it('keeps the findings and regular payments when the month could not be read, and tries it again', async () => {
    insights.page.mockRejectedValueOnce(new Error('down'));
    renderScreen();
    expect(await screen.findByText("We couldn't load your insights.")).toBeOnTheScreen();
    expect(await screen.findByText('Your bank took ₹590 in charges.')).toBeOnTheScreen();
    expect(await screen.findByText('Still to go out')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(HEAD)).toBeOnTheScreen();
  });

  it('shows the month while the others load, and when they fail', async () => {
    ai.lookAt.mockReturnValue(new Promise(() => {}));
    recurring.list.mockRejectedValue(new Error('down'));
    people.list.mockRejectedValue(new Error('404'));
    people.suggestions.mockRejectedValue(new Error('404'));
    renderScreen();
    expect(await screen.findByText(HEAD)).toBeOnTheScreen();
    expect(await screen.findByText("We couldn't load your repeating payments.")).toBeOnTheScreen();
    expect(screen.queryByText('With people')).toBeNull();
  });
});

describe('the month', () => {
  it('reads the picked month, and goes back to the newest list for the newest', async () => {
    renderScreen();
    await screen.findByText(HEAD);
    await pick('September 2026', 'August 2026');
    expect(await screen.findByText(AUGUST.headline)).toBeOnTheScreen();
    expect(ai.lookAt).toHaveBeenLastCalledWith('2026-08');
    await pick('August 2026', 'September 2026');
    expect(await screen.findByText(HEAD)).toBeOnTheScreen();
    // The newest month is no pick at all: the page and the tab's dot count one list.
    expect(insights.page).not.toHaveBeenCalledWith('2026-09');
    expect(ai.lookAt).toHaveBeenLastCalledWith(undefined);
  });

  it('opens the full month a part month points to', async () => {
    insights.page.mockImplementation((m) => Promise.resolve(m === '2026-08' ? AUGUST
      : month({ state: 'UNFINISHED', comparison: null, headline: 'September so far: ₹9,000.', fullMonth: '2026-08', fullMonthNote: 'August is the last full month.' })));
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'See August' }));
    expect(await screen.findByText(AUGUST.headline)).toBeOnTheScreen();
  });

  it('still offers Undo after looking at another month and coming back', async () => {
    ai.lookAt.mockImplementation((m) => Promise.resolve({ rows: m ? [] : [FEE], orderedByAi: false }));
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: /^Got it: Your bank/ }));
    insights.acknowledgements.mockResolvedValue([{ kind: 'BANK_CHARGE', itemKey: 'fee' }]);
    await pick('September 2026', 'August 2026');
    await screen.findByText(AUGUST.headline);
    await pick('August 2026', 'September 2026');
    expect(await screen.findByRole('button', { name: 'Undo: Your bank took ₹590 in charges' })).toBeOnTheScreen();
  });
});

describe('how sure the categories are', () => {
  const answer = (over: Record<string, unknown> = {}) => ({
    categorizationConfidenceScore: 86, categorizationConfidenceTransactionCount: 42, reportingMonth: '2026-09', ...over,
  });
  const HINT = 'Shows how sure the categories are';

  it('opens from the dates covered', async () => {
    summary.mockResolvedValue(answer());
    renderScreen();
    fireEvent.press(await screen.findByHintText(HINT));
    expect(screen.getByText('Based on 42 automatically categorized transactions in September 2026')).toBeOnTheScreen();
    fireEvent.press(screen.getByHintText(HINT));
    expect(screen.queryByText(/automatically categorized/)).toBeNull();
  });

  it('is not offered beside another month, or without a score', async () => {
    summary.mockResolvedValue(answer({ reportingMonth: '2026-10' }));
    renderScreen();
    await screen.findByText(HEAD);
    await waitFor(() => expect(summary).toHaveBeenCalled());
    expect(screen.queryByHintText(HINT)).toBeNull();
  });
});

describe('regular payments', () => {
  const openList = async () => fireEvent.press(await screen.findByRole('button', { name: 'See all regular payments' }));

  it('takes a dismissed payment away at once and reads "Worth a look" again', async () => {
    resetHapticCalls();
    renderScreen();
    await screen.findByText('Your bank took ₹590 in charges.');
    await openList();
    const before = ai.lookAt.mock.calls.length;
    recurring.list.mockResolvedValue([]);
    fireEvent.press(screen.getByRole('button', { name: 'Not recurring: dismiss sample tv' }));
    await waitFor(() => expect(screen.queryByText('sample tv') === null).toBe(true));
    expect(recurring.dismiss).toHaveBeenCalledWith('sample tv');
    await waitFor(() => expect(ai.lookAt.mock.calls.length).toBe(before + 1));
    expectHaptics({ success: 1 });
  });

  it('brings back only the one that was not saved, when another was dismissed after it', async () => {
    const [first] = await recurring.list();
    const gym = { ...first, merchant: 'sample gym' };
    recurring.list.mockResolvedValueOnce([first, gym]).mockResolvedValue([first]);
    let fail!: () => void;
    recurring.dismiss.mockImplementation((merchant: string) =>
      (merchant === 'sample gym' ? Promise.resolve() : new Promise((_, reject) => { fail = () => reject(new Error('down')); })) as never);
    renderScreen();
    await openList();
    fireEvent.press(screen.getByRole('button', { name: 'Not recurring: dismiss sample tv' }));
    await waitFor(() => expect(recurring.dismiss).toHaveBeenCalledWith('sample tv'));
    fireEvent.press(screen.getByRole('button', { name: 'Not recurring: dismiss sample gym' }));
    await waitFor(() => expect(recurring.dismiss).toHaveBeenCalledWith('sample gym'));
    await act(async () => { fail(); });
    expect(await screen.findByRole('button', { name: 'Not recurring: dismiss sample tv' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Not recurring: dismiss sample gym' })).toBeNull();
  });

  it('brings it back when that was not saved', async () => {
    recurring.dismiss.mockRejectedValue(new Error('down'));
    resetHapticCalls();
    renderScreen();
    await openList();
    fireEvent.press(screen.getByRole('button', { name: 'Not recurring: dismiss sample tv' }));
    await waitFor(() => expectHaptics({ error: 1 }));
    expect(await screen.findByTestId('upcoming')).toBeOnTheScreen();
  });
});

describe('the screen itself', () => {
  it('stops its title growing before the word breaks on a small phone', async () => {
    renderScreen();
    await screen.findByText(HEAD);
    expect(screen.getByText('Insights').props.maxFontSizeMultiplier).toBe(1.8);
  });

  it('blocks screen capture, and hands its list to a second tap on the tab', async () => {
    renderScreen();
    expect(usePreventScreenCapture).toHaveBeenCalled();
    await waitFor(() => {
      const calls = (useScrollToTop as jest.Mock).mock.calls;
      expect(typeof calls[calls.length - 1][0].current?.scrollTo).toBe('function');
    });
  });

  it('reads everything again on a pull', async () => {
    const { UNSAFE_getByType } = renderScreen();
    await screen.findByText(HEAD);
    await screen.findByText('Your bank took ₹590 in charges.');
    act(() => UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh());
    for (const read of [insights.page, ai.lookAt, recurring.list, people.list, summary]) {
      await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    }
  });

  it('counts a visit and the checklist step after 1.5 seconds, not before', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    (onboardingApi.getChecklist as jest.Mock).mockResolvedValue({ items: [{ key: 'VIEW_INSIGHTS', completed: false }], completedCount: 0, totalCount: 6 });
    renderScreen();
    await act(async () => { await jest.advanceTimersByTimeAsync(1400); });
    expect(usageApi.recordView).not.toHaveBeenCalled();
    expect(trackFunnel).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(300); });
    expect(usageApi.recordView).toHaveBeenCalledWith('insights');
    expect(trackFunnel).toHaveBeenCalledWith('INSIGHTS_OPENED');
    expect(onboardingApi.completeChecklistItem).toHaveBeenCalledWith('VIEW_INSIGHTS');
    jest.useRealTimers();
  });
});

// Import's Done step opens Insights on the statement's month. That month is for that visit: once the person
// leaves, the screen goes back to the newest month, unless they picked a month themselves while here.
describe('leaving the tab', () => {
  type Nav = { useRoute: () => unknown; useNavigation: () => Record<string, unknown> };
  const navModule = jest.requireMock('@react-navigation/native') as Nav;
  const at = (name: string) => ({ index: 0, routes: [{ name }] });
  let moved: Set<(e: unknown) => void>;
  let setParams: jest.Mock;
  let restore: () => void = () => {};

  beforeEach(() => {
    moved = new Set();
    setParams = jest.fn();
    const stub = navModule.useNavigation();
    const before = { ...stub };
    Object.assign(stub, {
      setParams,
      getState: () => at('Insights'),
      addListener: (_: string, listener: (e: unknown) => void) => { moved.add(listener); return () => { moved.delete(listener); }; },
    });
    const useRoute = jest.spyOn(navModule, 'useRoute').mockReturnValue({ params: { month: '2026-08', nonce: 1 } });
    restore = () => { useRoute.mockRestore(); delete stub.setParams; Object.assign(stub, before); };
  });
  afterEach(() => restore());

  // fynOverTabs.integration.test.tsx has the real tabs, and that Ask Fyn opening over them is not leaving.
  const leave = () => act(() => { [...moved].forEach((listener) => listener({ data: { state: at('Home') } })); });

  it('shows the month it was opened with, and the newest once the person leaves', async () => {
    renderScreen();
    expect(await screen.findByText(AUGUST.headline)).toBeOnTheScreen();
    expect(ai.lookAt).toHaveBeenCalledWith('2026-08');
    leave();
    expect(await screen.findByText(HEAD)).toBeOnTheScreen();
    expect(setParams).toHaveBeenCalledWith({ month: undefined, nonce: undefined });
  });

  it('keeps a month the person picked while here', async () => {
    (reportsApi.availableMonths as jest.Mock).mockResolvedValue(['2026-07', '2026-08', '2026-09']);
    insights.page.mockImplementation((m) => Promise.resolve(m === '2026-07' ? month({ month: '2026-07', headline: 'July was usual.' }) : AUGUST));
    renderScreen();
    await pick('August 2026', 'July 2026');
    await screen.findByText('July was usual.');
    leave();
    expect(await screen.findByRole('button', { name: 'Change month, currently July 2026' })).toBeOnTheScreen();
    expect(setParams).not.toHaveBeenCalled();
  });

  it('ends the visit: a finished row and its Undo are gone', async () => {
    jest.spyOn(navModule, 'useRoute').mockReturnValue({ params: undefined });
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: /^Got it: Your bank/ }));
    insights.acknowledgements.mockResolvedValue([{ kind: 'BANK_CHARGE', itemKey: 'fee' }]);
    expect(within(screen.getByTestId('worth-a-look')).getByText('All done')).toBeOnTheScreen();
    leave();
    await waitFor(() => expect(screen.queryByTestId('worth-a-look') === null).toBe(true), { timeout: 5000 });
  });
});
