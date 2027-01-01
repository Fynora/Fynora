import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, Dimensions, Keyboard, RefreshControl, StyleSheet } from 'react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useNavigation, useScrollToTop } from '@react-navigation/native';
import {
  accountsApi, budgetsApi, dashboardApi, entitlementsApi, exitSurveyApi, goalsApi, importApi, importJobsApi, notesApi, reportsApi, transactionsApi,
  type ImportJobProgress, type ImportSessionSummary,
} from '../api/endpoints';
import { ToastProvider } from '../context/ToastContext';
import { withBypass } from '../lib/changeSync';
import { useMarkInteractive } from '../lib/observe';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { trackNavigation, trackNavSearch } from '../lib/trackNavigation';
import { spacing } from '../theme';
import { flowOf, november, october, reachOf } from '../test/moneyFlowData';
import type { DashboardSummary, MoneyFlow } from '../types';
import { MoneyFlowScreen } from './MoneyFlowScreen';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ email: 'a@example.com', fullName: 'Asha Rao' }) }));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn(), trackNavSearch: jest.fn() }));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
jest.mock('../lib/observe', () => ({ useMarkInteractive: jest.fn() }));
jest.mock('../lib/prefetchAdjacentScreens', () => ({ usePrefetchAdjacentScreens: jest.fn() }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
jest.mock('../lib/changeSync', () => {
  const actual = jest.requireActual('../lib/changeSync');
  return { ...actual, withBypass: jest.fn(actual.withBypass) };
});
// Its own tests cover it (components/OfferPopup.test.tsx); here only whether it is held back matters.
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
const mockFocus = { focused: true };
jest.mock('expo-status-bar', () => {
  const { View } = jest.requireActual('react-native');
  return { StatusBar: ({ style }: { style: string }) => <View testID={`clock-${style}`} /> };
});
jest.mock('../components/GiftLetter', () => ({ GiftLetter: () => null }));
jest.mock('../components/OfferPopup', () => {
  const { Text } = jest.requireActual('react-native');
  return { OfferPopup: ({ suppressed }: { suppressed: boolean }) => <Text>{suppressed ? 'offer held back' : 'offer allowed'}</Text> };
});
jest.mock('../api/endpoints', () => ({
  dashboardApi: { summary: jest.fn(), timeline: jest.fn().mockResolvedValue([]), momentum: jest.fn().mockResolvedValue({ activeMonths: 0, windowMonths: 6 }) },
  statementRefreshApi: { overview: jest.fn().mockResolvedValue({ enabled: false, savePasswordAvailable: false, updatable: [], needsPassword: [] }) },
  accountsApi: { list: jest.fn(), update: jest.fn() },
  budgetsApi: { list: jest.fn() },
  goalsApi: { list: jest.fn() },
  importApi: { listSessions: jest.fn() },
  importJobsApi: { recent: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
  notesApi: { list: jest.fn() },
  categoriesApi: { list: jest.fn().mockResolvedValue([]) },
  peopleApi: {},
  aiInsightsApi: { lookAt: jest.fn().mockResolvedValue({ rows: [], orderedByAi: false }) },
  insightsApi: { acknowledgements: jest.fn().mockResolvedValue([]) },
  reportsApi: { availableMonths: jest.fn(), forMonth: jest.fn(), trend: jest.fn() },
  transactionsApi: {
    search: jest.fn(), confirmNotDuplicate: jest.fn(),
    quickSort: jest.fn().mockResolvedValue({ questions: [], waitingTotal: 0, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] } }),
  },
  onboardingApi: { getChecklist: jest.fn().mockResolvedValue({ items: [], completedCount: 6, totalCount: 6 }) },
  activationApi: { question: jest.fn().mockResolvedValue(null), answer: jest.fn() },
  exitSurveyApi: { current: jest.fn().mockResolvedValue(null), shown: jest.fn().mockResolvedValue(undefined), dismiss: jest.fn(), answer: jest.fn().mockResolvedValue(undefined) },
}));

// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;
const nav = jest.requireMock('@react-navigation/native') as { useRoute: () => { params?: object } };
let ask: object | undefined;
nav.useRoute = () => ({ params: ask });
(nav as { useIsFocused?: () => boolean }).useIsFocused = () => mockFocus.focused;
const summaryApi = dashboardApi.summary as jest.Mock;
const accounts = accountsApi.list as jest.Mock;
const forMonth = reportsApi.forMonth as jest.Mock;
const plan = entitlementsApi.mine as jest.Mock;

const bank = { id: 'x', officialName: 'X Bank', shortName: 'X', colorHex: '#123456', initials: 'XB', websiteUrl: null };
const ACCOUNT = { id: 'a1', name: 'Sample Savings', accountType: 'SAVINGS', balance: 284650, bank, accountNumberMasked: 'XX1234' };
const summary = (over: Partial<DashboardSummary> = {}) => ({
  netWorth: 358790, cardsWithUnknownAmountOwed: 0, monthlyIncome: 145000, monthlyExpense: 78554,
  reportingMonth: '2026-11', reportingMonthIsCurrent: false, moneyFlow: november, actions: [], notifications: [],
  healthScoreAvailable: false, healthScore: null, healthScoreTransactionCount: 4, healthScoreMinTransactions: 10,
  healthBreakdown: {}, healthBreakdownDetail: {}, duplicateTransactionCount: 0, detectedDuplicates: [], categoryReviewTransactionCount: 0,
  limitedHistory: false, historyMonthCount: 6, limitedHistoryMonthFloor: 3, statementCount: 8, accountCount: 2, ...over,
}) as unknown as DashboardSummary;
const trendPoint = (month: string, flow: MoneyFlow) => ({
  month, income: flow.income, expense: flow.expense, complete: true, result: flow.result, reach: flow.reach.code, shown: flow.shown,
});

let client: QueryClient;
const tree = () => <QueryClientProvider client={client}><ToastProvider><MoneyFlowScreen /></ToastProvider></QueryClientProvider>;
function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(tree());
}
const sentence = () => screen.findByTestId('flow-sentence');
const kept = (text: string | RegExp) => waitFor(() => expect(screen.getByTestId('flow-sentence')).toHaveProp('accessibilityLabel', expect.stringMatching(text)));
/** Everything said on the screen, shown or read out. */
const words = () => {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node) {
      const { props, children } = node as { props: { accessibilityLabel?: string }; children: unknown };
      out.push(props.accessibilityLabel ?? '');
      walk(children);
    }
  };
  walk(screen.toJSON());
  return out.join('\n');
};
async function pick(name: string) {
  fireEvent.press(screen.getByRole('button', { name: /Change month$/ }));
  fireEvent.press(await screen.findByTestId(`option-${name}`));
}

beforeEach(() => {
  jest.clearAllMocks();
  ask = undefined;
  summaryApi.mockReset().mockResolvedValue(summary());
  accounts.mockReset().mockResolvedValue([ACCOUNT]);
  plan.mockReset().mockResolvedValue({ planCode: 'FREE' });
  (budgetsApi.list as jest.Mock).mockReset().mockResolvedValue([{ id: 'b', categoryName: 'Groceries', monthlyLimit: 5000, spentThisMonth: 5200 }]);
  (goalsApi.list as jest.Mock).mockReset().mockResolvedValue([]);
  (reportsApi.availableMonths as jest.Mock).mockReset().mockResolvedValue(['2026-10', '2026-11']);
  (importApi.listSessions as jest.Mock).mockReset().mockResolvedValue([]);
  (importJobsApi.recent as jest.Mock).mockReset().mockResolvedValue([]);
  mockFocus.focused = true;
  forMonth.mockReset().mockResolvedValue({ month: '2026-10', income: 100000, expense: 90000, moneyFlow: october });
  (reportsApi.trend as jest.Mock).mockReset().mockResolvedValue([trendPoint('2026-10', october), trendPoint('2026-11', november)]);
  (transactionsApi.search as jest.Mock).mockReset().mockResolvedValue({ content: [], totalElements: 0 });
});
afterEach(() => onlineManager.setOnline(true));

// Quick notes are not payments: their sum is a card of its own, in neither the month's part nor today's.
describe('quick notes', () => {
  const notes = notesApi.list as jest.Mock;
  beforeEach(() => notes.mockReset());

  it('shows no notes card, and does not ask for notes, while quick notes are off', async () => {
    show();
    await sentence();
    await screen.findByText('Sample Savings');
    expect(screen.queryByTestId('notes-card')).toBeNull();
    expect(notes).not.toHaveBeenCalled();
  });

  it('shows what the notes add up to outside the today part, and leaves the hero as it was', async () => {
    plan.mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: { QUICK_NOTES: true } });
    notes.mockResolvedValue({ notes: [], total: 450, count: 3 });
    show();
    const hero = (await sentence()).props.accessibilityLabel;
    const card = await screen.findByTestId('notes-card');
    expect(within(card).getByText('₹450')).toBeOnTheScreen();
    expect(within(card).getByText('in 3 notes, outside your proven total')).toBeOnTheScreen();
    expect(within(screen.getByTestId('today')).queryByText(/outside your proven total/)).toBeNull();
    expect(screen.getByTestId('flow-sentence')).toHaveProp('accessibilityLabel', hero);
    expect(hero).not.toMatch(/450/);
  });

  // A note written on another phone reaches this one no other way: notes are not part of the change stamp.
  it('reads the notes again when the page is pulled down', async () => {
    plan.mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: { QUICK_NOTES: true } });
    notes.mockResolvedValue({ notes: [], total: 450, count: 3 });
    show();
    await sentence();
    const card = await screen.findByTestId('notes-card');
    notes.mockResolvedValue({ notes: [], total: 510, count: 4 });
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(await within(card).findByText('₹510')).toBeOnTheScreen();
    expect(notes).toHaveBeenCalledTimes(2);
  });

  it('does not ask for notes on a pull while quick notes are off', async () => {
    show();
    await sentence();
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    await sentence();
    expect(notes).not.toHaveBeenCalled();
  });
});

// What a jump leaves above the part it goes to, so its title is not under the phone's clock.
const clear = 47 + spacing.sm;

describe('the money flow dashboard', () => {
  it('answers for the newest month, and names it', async () => {
    show();
    await kept(/^You kept ₹66,446 of the ₹1,45,000 that came in/);
    expect(screen.getByRole('button', { name: 'November 2026. Change month' })).toBeOnTheScreen();
    expect(screen.getByText('3 tracked accounts · Statements through 30 Nov')).toBeOnTheScreen();
  });

  it('has no greeting, quote or emoji, and no second import button', async () => {
    show();
    await sentence();
    expect(words()).not.toMatch(/good (morning|afternoon|evening|night)|Asha|small steps|\p{Extended_Pictographic}/iu);
    expect(screen.queryByRole('button', { name: 'Import statement' })).toBeNull();
  });

  it('puts the month first, then where you stand today', async () => {
    show();
    await sentence();
    await screen.findByText('Sample Savings');
    expect(screen.getAllByRole('header').filter((h) => !h.props.accessibilityLabel).map((h) => [h.props.children].flat().join(''))).toEqual([
      "November's transactions", 'Month by month', 'Where you stand today', 'Net worth', 'Needs you',
      expect.stringMatching(/'s budgets, and goals$/), 'Financial health',
    ]);
  });

  it('changes the hero and the payments with the month, and never the today part', async () => {
    show();
    await sentence();
    await screen.findByText('₹5,200 of ₹5,000');
    const today = () => within(screen.getByTestId('today')).getAllByText(/./).map((n) => [n.props.children].flat(3).join(''));
    const before = today();
    await pick('October 2026');
    await kept(/^You kept ₹10,000 of the ₹1,00,000 that came in/);
    expect(screen.getByRole('button', { name: 'October 2026. Change month' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: "October's transactions" })).toBeOnTheScreen();
    expect(screen.queryByTestId('option-October 2026')).toBeNull();
    expect(today()).toEqual(before);
    expect(accounts).toHaveBeenCalledTimes(1);
  });

  it('explains why expenses changed in the newest month and in an earlier one, each with its own changes', async () => {
    summaryApi.mockResolvedValue(summary({ expenseCategoryMovers: [{ category: 'Dining', currentAmount: 9640, priorAmount: 5000, pctChange: 92.8 }] }));
    forMonth.mockResolvedValue({
      month: '2026-10', income: 100000, expense: 90000, moneyFlow: october,
      expenseCategoryMovers: [{ category: 'Travel', currentAmount: 21000, priorAmount: 3500, pctChange: 500 }],
    });
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Why expenses changed' }));
    expect(screen.getByText('Compared with October: Dining ₹4,640 more.')).toBeOnTheScreen();
    await pick('October 2026');
    await kept(/₹10,000/);
    fireEvent.press(screen.getByRole('button', { name: 'Why expenses changed' }));
    expect(screen.getByText('Compared with September: Travel ₹17,500 more.')).toBeOnTheScreen();
  });

  it('opens a month from the chart too, and lets go of the chosen part', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: /^Rent, ₹32,000/ }));
    expect(screen.getByRole('button', { name: 'See payments' })).toBeOnTheScreen();
    fireEvent.press(await screen.findByRole('button', { name: /^October 2026: income/ }));
    await kept(/₹10,000/);
    expect(screen.queryByRole('button', { name: 'See payments' })).toBeNull();
  });

  // A month that still has to load takes the sentence away and puts a new one in its place.
  it('reads the answer out once when the month changes, loaded before or not, and not when figures are refreshed', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
    show();
    await sentence();
    expect(say).not.toHaveBeenCalled();
    await pick('October 2026');
    await kept(/₹10,000/);
    expect(say.mock.calls).toEqual([['You kept ₹10,000 of the ₹1,00,000 that came in.', { queue: true }]]);
    await pick('November 2026');
    await kept(/₹66,446/);
    expect(say).toHaveBeenCalledTimes(2);
    expect(say).toHaveBeenLastCalledWith('You kept ₹66,446 of the ₹1,45,000 that came in.', { queue: true });
    summaryApi.mockResolvedValue(summary({ moneyFlow: flowOf({ ...november, shown: { ...november.shown, kept: 66000 } }) }));
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    await kept(/₹66,000/);
    expect(say).toHaveBeenCalledTimes(2);
    say.mockRestore();
  });

  // The page runs under the phone's clock (47 high here), and the panel is dark in the light theme too.
  it('turns the clock light while the dark panel is behind it, and only on this tab', async () => {
    show();
    await kept(/₹66,446/);
    const clock = () => screen.queryByTestId('clock-light');
    const scrollTo = (y: number) => fireEvent.scroll(screen.getByTestId('dashboard-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
    const panel = (y: number, height: number) =>
      fireEvent(screen.getByTestId('dashboard-hero-place'), 'layout', { nativeEvent: { layout: { x: 0, y, width: 350, height } } });
    panel(200, 400);
    expect(clock()).toBeNull();
    scrollTo(176);
    expect(clock()).toBeNull();
    scrollTo(177);
    expect(clock()).toBeOnTheScreen();
    scrollTo(576);
    expect(clock()).toBeOnTheScreen();
    scrollTo(577);
    expect(clock()).toBeNull();
    // A month with more in it makes the panel longer without a scroll.
    panel(200, 500);
    expect(clock()).toBeOnTheScreen();
    mockFocus.focused = false;
    try {
      screen.rerender(tree());
      expect(clock()).toBeNull();
    } finally { mockFocus.focused = true; }
  });

  // The answer is at the top, off the screen when the chart is on it.
  it('goes up to the answer when a month is tapped in the chart, also the one already open', async () => {
    show();
    const october = await screen.findByRole('button', { name: /^October 2026: income/ });
    const scrollTo = jest.spyOn((useScrollToTop as jest.Mock).mock.calls.at(-1)[0].current, 'scrollTo').mockImplementation(() => {});
    fireEvent.press(october);
    expect(scrollTo.mock.calls).toEqual([[{ y: 0, animated: true }]]);
    await kept(/₹10,000/);
    fireEvent.press(screen.getByRole('button', { name: /^October 2026: income/ }));
    expect(scrollTo).toHaveBeenCalledTimes(2);
    await pick('November 2026');
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('gives the month no button when there is only one', async () => {
    (reportsApi.availableMonths as jest.Mock).mockResolvedValue(['2026-11']);
    show();
    await sentence();
    expect(screen.getByRole('header', { name: 'November 2026' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Change month/ })).toBeNull();
  });

  it('jumps to what needs you, and to today, taking a screen reader along', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    summaryApi.mockResolvedValue(summary({ actions: [{ kind: 'PAYMENTS_TO_SORT', count: 5, name: null, date: null, amount: null, targetId: null }] as never }));
    show();
    const button = await screen.findByRole('button', { name: '1 needs you' });
    fireEvent(screen.getByTestId('today'), 'layout', { nativeEvent: { layout: { x: 0, y: 900, width: 350, height: 800 } } });
    fireEvent(screen.getByTestId('needs-you'), 'layout', { nativeEvent: { layout: { x: 0, y: 260, width: 350, height: 200 } } });
    const calls = (useScrollToTop as jest.Mock).mock.calls;
    const scrollTo = jest.spyOn(calls[calls.length - 1][0].current, 'scrollTo').mockImplementation(() => {});
    fireEvent.press(button);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 1160 - clear, animated: true });
    fireEvent.press(screen.getByRole('button', { name: "Today's position" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 900 - clear, animated: true });
    expect(focus).toHaveBeenCalledTimes(2);
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  });

  it('gives plain income and expenses, with no sentence and no list, when an older server answers', async () => {
    summaryApi.mockResolvedValue(summary({ moneyFlow: undefined, actions: undefined }));
    show();
    expect(await screen.findByText('₹1,45,000')).toBeOnTheScreen();
    expect(screen.getByText('₹78,554')).toBeOnTheScreen();
    expect(screen.queryByTestId('flow-sentence')).toBeNull();
    expect(screen.queryByText('All clear')).toBeNull();
    expect(screen.queryByText('Needs you')).toBeNull();
  });

  it('says it is the newest month when nothing tells how far the statements reach', async () => {
    const flow = flowOf({ ...november, reach: reachOf({ code: 'UNKNOWN', trackedAccounts: 0, through: null }) });
    summaryApi.mockResolvedValue(summary({ moneyFlow: flow }));
    show();
    await sentence();
    expect(screen.getByText('Your newest month with payments')).toBeOnTheScreen();
  });

  it('tells someone with little history, and nobody else', async () => {
    show();
    await sentence();
    expect(screen.queryByText('Based on a short history')).toBeNull();
    summaryApi.mockResolvedValue(summary({ limitedHistory: true, historyMonthCount: 1, statementCount: 1, accountCount: 1 }));
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    expect(await screen.findByText('Based on a short history')).toBeOnTheScreen();
  });

  it('keeps the exit question\'s form above the keyboard, and goes back to the thank-you once it is sent', async () => {
    (exitSurveyApi.current as jest.Mock).mockResolvedValueOnce({ id: 's1', planCode: 'PLUS', showing: 1 });
    const listeners = jest.spyOn(Keyboard, 'addListener');
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'A feature I needed was missing' }));
    const page = (useScrollToTop as jest.Mock).mock.calls.at(-1)[0].current;
    const scrollTo = jest.spyOn(page, 'scrollTo').mockImplementation(() => {});
    page.scrollResponderScrollNativeHandleToKeyboard = jest.fn();
    expect(screen.getByTestId('dashboard-scroll')).toHaveProp('automaticallyAdjustKeyboardInsets', true);
    expect(screen.getByTestId('dashboard-scroll')).toHaveProp('keyboardShouldPersistTaps', 'handled');
    fireEvent(screen.getByTestId('dashboard-notice-place'), 'layout', { nativeEvent: { layout: { x: 0, y: 610, width: 343, height: 400 } } });
    fireEvent(screen.getByLabelText("Anything else you'd like us to know? Optional"), 'focus');
    const onShown = listeners.mock.calls.filter(([event]) => event === 'keyboardDidShow').at(-1)![1];
    act(() => onShown({} as never));
    expect(page.scrollResponderScrollNativeHandleToKeyboard).toHaveBeenCalledWith(expect.anything(), spacing.md, true);
    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));
    expect(await screen.findByText('Thank you. Your feedback helps us make Fynora better.')).toBeOnTheScreen();
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 610 - clear, animated: true });
    listeners.mockRestore();
  });
});

describe('a new account', () => {
  beforeEach(() => {
    summaryApi.mockResolvedValue(summary({
      reportingMonth: null, statementCount: 0, reportingMonthIsCurrent: true, moneyFlow: null, netWorth: 0, monthlyIncome: 0, monthlyExpense: 0, limitedHistory: true, historyMonthCount: 0,
    }));
    (reportsApi.availableMonths as jest.Mock).mockResolvedValue([]);
  });

  const jobs = importJobsApi.recent as jest.Mock;
  const sessions = importApi.listSessions as jest.Mock;
  const job = (over: Partial<ImportJobProgress>): ImportJobProgress => ({
    jobId: 'j1', fileName: 'november.pdf', status: 'PARSING', userStatus: 'PROCESSING', rowsTotal: null, rowsProcessed: 0,
    createdAt: new Date().toISOString(), startedAt: null, finishedAt: null, importSessionId: null, error: null, correlationId: null, ...over,
  });
  const review = (over: Partial<ImportSessionSummary> = {}): ImportSessionSummary => ({
    id: 's1', fileName: 'november.pdf', rowCount: 48, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), ...over,
  });

  it('is asked for a statement, and shown an example that says it is one', async () => {
    accounts.mockResolvedValue([]);
    show();
    expect(await screen.findByText('See where your money went last month')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Your money' })).toBeOnTheScreen();
    expect(screen.getByText('No statements yet')).toBeOnTheScreen();
    expect(screen.getByText('Example month, not your money')).toBeOnTheScreen();
    expect(screen.getByLabelText('Example: You kept ₹28,100 of the ₹85,000 that came in.')).toBeOnTheScreen();
    expect(screen.queryByText('Where you stand today')).toBeNull();
    expect(screen.queryByRole('button', { name: "Today's position" })).toBeNull();
    expect(screen.queryByText('Based on a short history')).toBeNull();
    expect(transactionsApi.search).not.toHaveBeenCalled();
    expect(reportsApi.trend).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Import statement' }));
    expect(navigate).toHaveBeenCalledWith('Import');
    expect((useMarkInteractive as jest.Mock).mock.calls.at(-1)).toEqual([true]);
  });

  it('tells the share of a part of the example, and never opens payments from it', async () => {
    show();
    const rent = await screen.findByRole('button', { name: 'Example: Rent, ₹22,000, 26% of what came in' });
    fireEvent.press(rent);
    expect(screen.getByTestId('example-detail')).toHaveTextContent('Rent ₹22,000, 26% of what came in.');
    expect(rent.props.accessibilityHint).toBeUndefined();
    fireEvent.press(rent);
    expect(screen.getByTestId('example-detail')).toHaveTextContent('Tap a part to see its share.');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('still sees where it stands once there is an account, without a score', async () => {
    show();
    expect(await screen.findByText('Sample Savings')).toBeOnTheScreen();
    expect(await screen.findByText('See where your money went last month')).toBeOnTheScreen();
    expect(screen.queryByText('Financial health')).toBeNull();
  });

  it('goes straight into checking a statement that is ready', async () => {
    sessions.mockResolvedValue([review()]);
    show();
    expect(await screen.findByText('Your statement is ready to check')).toBeOnTheScreen();
    expect(screen.getByText('No statements added yet')).toBeOnTheScreen();
    expect(screen.queryByText(/^Example/)).toBeNull();
    expect(screen.getByLabelText('Step 3 of 4: Checked by you')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Finish checking' }));
    expect(navigate).toHaveBeenCalledWith('Import', { resume: { sessionId: 's1', nonce: expect.any(Number) } });
  });

  it('sends a statement of several accounts to the website', async () => {
    sessions.mockResolvedValue([review({ multiAccount: true })]);
    show();
    expect(await screen.findByText(/finish it on the Fynora website/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Finish checking' })).toBeNull();
  });

  it.each([
    ['Add password', { status: 'HELD_FOR_REVIEW', lockedHold: { lockedWithoutPassword: true, canAddPassword: true, passwordNeededBy: null, reviewDueAt: null } }],
    ['See progress', { status: 'PARSING' }],
    ['See what happened', { status: 'FAILED', error: 'This PDF is a scan.' }],
  ] as const)('%s opens the uploads that are not finished', async (name, over) => {
    jobs.mockResolvedValue([job(over as Partial<ImportJobProgress>)]);
    show();
    fireEvent.press(await screen.findByRole('button', { name }));
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
  });

  it('asks again on coming back to the tab, and says what changed', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    jobs.mockResolvedValue([job({})]);
    const { rerender } = show();
    await screen.findByText("We're reading your statement");
    expect(say).not.toHaveBeenCalled();
    mockFocus.focused = false;
    rerender(tree());
    jobs.mockResolvedValue([job({ status: 'COMPLETED', reviewState: 'OPEN', importSessionId: 's1' })]);
    sessions.mockResolvedValue([review()]);
    mockFocus.focused = true;
    rerender(tree());
    expect(await screen.findByText('Your statement is ready to check')).toBeOnTheScreen();
    expect(say).toHaveBeenCalledWith('Your statement is ready to check', { queue: true });
    say.mockRestore();
  });

  it('asks for a statement when neither list loads', async () => {
    jobs.mockRejectedValue(new Error('down'));
    sessions.mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByRole('button', { name: 'Import statement' })).toBeOnTheScreen();
  });

  it('asks again by itself after a list did not load', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    try {
      jobs.mockRejectedValue(new Error('down'));
      sessions.mockRejectedValue(new Error('down'));
      show();
      await screen.findByText('See where your money went last month');
      // The card stays while the lists are on their way again.
      let answer: (list: ImportJobProgress[]) => void = () => {};
      jobs.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      sessions.mockResolvedValue([]);
      await act(async () => { await jest.advanceTimersByTimeAsync(15_100); });
      expect(screen.getByText('See where your money went last month')).toBeOnTheScreen();
      await act(async () => { answer([job({ status: 'HELD_FOR_REVIEW' })]); });
      expect(await screen.findByText("We're checking your statement by hand")).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('knows a statement was added even when it holds nothing to count', async () => {
    summaryApi.mockResolvedValue({ ...await summaryApi(), statementCount: 1 });
    show();
    expect(await screen.findByText('No income or spending to show yet')).toBeOnTheScreen();
    expect(screen.getByText('1 statement added')).toBeOnTheScreen();
    expect(screen.queryByText('No statements yet')).toBeNull();
  });

  it('waits for both lists before it says anything', async () => {
    jobs.mockReturnValue(new Promise(() => {}));
    show();
    expect(await screen.findByLabelText('Loading your first statement')).toBeOnTheScreen();
    expect(screen.queryByText('No statements yet')).toBeNull();
    expect((useMarkInteractive as jest.Mock).mock.calls.at(-1)).toEqual([false]);
  });

  it('a pull asks for the uploads again', async () => {
    show();
    await screen.findByText('No statements yet');
    const before = [jobs.mock.calls.length, sessions.mock.calls.length];
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect([jobs.mock.calls.length, sessions.mock.calls.length]).toEqual(before.map((n) => n + 1));
  });
});

it('asks nothing about uploads for a customer with a statement', async () => {
  show();
  await sentence();
  expect(importJobsApi.recent).not.toHaveBeenCalled();
  expect(importApi.listSessions).not.toHaveBeenCalled();
});

describe('when something cannot be loaded', () => {
  it('says so in the hero, and the accounts still load on their own', async () => {
    summaryApi.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your money flow.")).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Your money' })).toBeOnTheScreen();
    expect(await screen.findByText('Sample Savings')).toBeOnTheScreen();
    expect(screen.queryByText('Net worth')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await kept(/^You kept ₹66,446/);
  });

  it('keeps older figures and says when they are from', async () => {
    show();
    await sentence();
    const saved = new Date(client.getQueryState(['dashboard-summary'])!.dataUpdatedAt);
    const time = `${String(saved.getHours()).padStart(2, '0')}:${String(saved.getMinutes()).padStart(2, '0')}`;
    summaryApi.mockRejectedValueOnce(new Error('down'));
    await act(async () => { await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); });
    expect(await screen.findByText(`We couldn't refresh. Showing figures from ${time}.`)).toBeOnTheScreen();
    await kept(/^You kept ₹66,446/);
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/couldn['’]t refresh/i)).not.toBeOnTheScreen());
  });

  it('offline, says a month is not on this phone rather than showing another one', async () => {
    show();
    await sentence();
    act(() => onlineManager.setOnline(false));
    await pick('October 2026');
    expect(await screen.findByText("October isn't saved on this phone. Connect to see it.")).toBeOnTheScreen();
    expect(screen.queryByTestId('flow-sentence')).toBeNull();
    expect(words()).not.toContain('66,446 of');
    act(() => onlineManager.setOnline(true));
    await kept(/^You kept ₹10,000/);
  });

  it('keeps a long month name whole at very large text, with Today under it', async () => {
    const size = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 812, scale: 3, fontScale: 3.1 });
    show();
    expect(await screen.findByText('November 2026')).toHaveProp('maxFontSizeMultiplier', 1.8);
    expect(screen.getByTestId('dashboard-title')).toHaveStyle({ flexDirection: 'column' });
    size.mockRestore();
  });

  it('shows no figures while it loads for the first time', async () => {
    summaryApi.mockReturnValue(new Promise(() => {}));
    accounts.mockReturnValue(new Promise(() => {}));
    (budgetsApi.list as jest.Mock).mockReturnValue(new Promise(() => {}));
    show();
    expect(await screen.findByLabelText('Loading your money flow')).toBeOnTheScreen();
    expect(words()).not.toContain('₹');
    expect(screen.queryByText('No statements yet')).toBeNull();
    expect((useMarkInteractive as jest.Mock).mock.calls.at(-1)).toEqual([false]);
  });
});

describe('what the Home tab has always done', () => {
  it('blocks screenshots, and a second tap on the tab goes to the top', async () => {
    show();
    await sentence();
    expect(usePreventScreenCapture).toHaveBeenCalled();
    expect(typeof (useScrollToTop as jest.Mock).mock.calls.at(-1)[0].current?.scrollTo).toBe('function');
    expect((useMarkInteractive as jest.Mock).mock.calls.at(-1)).toEqual([true]);
  });

  it('searches all transactions', async () => {
    show();
    const search = await screen.findByRole('button', { name: 'Search transactions' });
    expect(StyleSheet.flatten(screen.getByTestId('dashboard-search').props.style)).toMatchObject({ width: 44, height: 44 });
    fireEvent.press(search);
    expect(trackNavSearch).toHaveBeenCalled();
    expect(trackNavigation).toHaveBeenCalledWith('transactions', 'search');
    expect(navigate).toHaveBeenCalledWith('Transactions', { everything: expect.any(Number) });
  });

  it.each([['FREE', null], ['PLUS', 'PLUS']])('shows the badge of a %s member', async (planCode, badge) => {
    plan.mockResolvedValue({ planCode });
    show();
    await sentence();
    expect(screen.getByText('FYNORA')).toBeOnTheScreen();
    if (badge) expect(await screen.findByText(badge)).toBeOnTheScreen();
    else expect(screen.queryByText('PLUS')).toBeNull();
  });

  it('a pull refreshes every part of the page, without waiting for the change stamp', async () => {
    show();
    await sentence();
    await screen.findByText('Sample Savings');
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(withBypass).toHaveBeenCalledTimes(1);
    for (const key of ['dashboard-summary', 'report-months', 'report', 'accounts', 'budgets', 'goals']) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['transactions', 'month'] });
    await waitFor(() => expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false));
  });

  it('opens Add transaction when the plus button asks, once for each ask', async () => {
    ask = { openAddTransaction: true, nonce: 1 };
    accounts.mockResolvedValue([]);
    show();
    expect(await screen.findByText(/a transaction always has to belong to one/)).toBeOnTheScreen();
    expect(screen.getByText('offer held back')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Close add transaction'));
    await waitFor(() => expect(screen.queryByText(/a transaction always has to belong to one/)).not.toBeOnTheScreen());
    expect(screen.getByText('offer allowed')).toBeOnTheScreen();
  });

  it('holds the offer back while a sheet of its own is open', async () => {
    show();
    await sentence();
    expect(screen.getByText('offer allowed')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: /Change month$/ }));
    expect(screen.getByText('offer held back', { includeHiddenElements: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByText('offer allowed')).toBeOnTheScreen();
  });
});

describe('Ask Fyn on Home', () => {
  const fynOn = () => plan.mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: { FYN_CHAT: true, FYN_ANSWERS: true } });
  it('opens from its bar, and with the month from the panel', async () => {
    fynOn();
    show();
    fireEvent.press(await screen.findByRole('button', { name: /^Ask Fyn\. / }));
    expect(navigate).toHaveBeenLastCalledWith('Fyn', { ask: undefined, place: { screen: 'home', month: '2026-11' }, nonce: expect.any(Number) });
    expect(trackNavigation).toHaveBeenLastCalledWith('ask-fyn', 'contextual');
    await sentence();
    fireEvent.press(screen.getByRole('button', { name: 'Ask Fyn about November' }));
    expect(navigate).toHaveBeenLastCalledWith('Fyn',
      { ask: expect.objectContaining({ from: '2026-11', categories: [] }), nonce: expect.any(Number) });
  });
  it('is not there while it is off', async () => {
    plan.mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: { FYN_CHAT: true } });
    show();
    await sentence();
    expect(screen.queryByRole('button', { name: /Ask Fyn/ })).toBeNull();
  });
  it('is not there for someone with no payments yet', async () => {
    fynOn();
    summaryApi.mockResolvedValue(summary({ reportingMonth: null, statementCount: 0, moneyFlow: null }));
    show();
    await screen.findByText('No statements yet');
    expect(screen.queryByRole('button', { name: /Ask Fyn/ })).toBeNull();
  });
});
