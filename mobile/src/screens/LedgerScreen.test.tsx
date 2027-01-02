import { BackHandler, FlatList, Keyboard, RefreshControl, StyleSheet } from 'react-native';
import { AppAlert } from '../lib/appAlert';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { LedgerScreen } from './LedgerScreen';
import * as titleBar from './transactions/TitleBar';
import { accountsApi, categoriesApi, entitlementsApi, onboardingApi, peopleApi, transactionsApi } from '../api/endpoints';
import { expectHaptics } from '../test/haptics';
import { DEFAULT_LEDGER_FILTERS, LEDGER_PAGE_SIZE } from '../lib/ledgerDefaults';
import { someTotals } from '../test/ledgerData';
import { ToastProvider } from '../context/ToastContext';
import { trackNavigation } from '../lib/trackNavigation';
import type { LedgerDrillThroughFilters } from '../navigation/types';
import type { Transaction } from '../types';
import { useScrollToTop } from '@react-navigation/native';
import { expectSkeletonNotSpinner, never } from '../test/loadingStates';

// Controllable stand-in for useRoute, same pattern ImportScreen.test.tsx uses for its own
// reimport-arrival params (Track C/C4).
let mockRouteParams: { filters?: LedgerDrillThroughFilters; everything?: number } | undefined;
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockRouteParams }),
  useScrollToTop: jest.fn(),
  useNavigation: () => ({ navigate: mockNavigate }),
  // Runs again when the effect changes, as the real one does while the screen is in front.
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: () => false }));

/**
 * Three outcomes of the same request must stay visibly different:
 *
 *   succeeded, no rows  -> "No payments yet", and the way to import
 *   succeeded, has rows -> the rows
 *   failed              -> "We couldn't load your transactions" + a retry that re-requests
 *
 * Before this, the first and third were identical. A failed search left `data` undefined, so
 * `txns` was [] and FlatList fell through to ListEmptyComponent -- telling someone who may have
 * years of imported history that they have none, and sending them to re-import data they already
 * own. The empty copy is not neutral: it is an instruction to go and fix a problem that does not
 * exist.
 *
 * The tests assert the DIFFERENCE between the three, not each in isolation, because the bug was
 * never that one state rendered wrongly -- it was that two states rendered the same.
 */

jest.mock('../api/endpoints', () => ({
  transactionsApi: {
    search: jest.fn(), remove: jest.fn(), updateCategory: jest.fn(), source: jest.fn(),
    // No other row from the payee unless a test says so: then a category change asks nothing.
    similar: jest.fn().mockResolvedValue({ similar: 0, keptByUser: 0 }),
    update: jest.fn(), create: jest.fn(), explanation: jest.fn(),
    markTransfer: jest.fn(), unmarkTransfer: jest.fn(),
    acknowledgeBankCorrection: jest.fn(), correctionHistory: jest.fn(),
    linkRefund: jest.fn(), unlinkRefund: jest.fn(),
    summary: jest.fn(), quickSort: jest.fn(),
  },
  inflowApi: {
    countsAs: jest.fn().mockResolvedValue({
      flowClass: 'UNRESOLVED', flowReason: 'PERSON_INFLOW', kind: null, appliedBy: null, choosable: true,
      notChoosableReason: null, senderAvailable: false, senderLabel: null, senderRowCount: 0, summary: 'Not counted yet',
    }),
    kinds: jest.fn().mockResolvedValue([{ id: 'k2', name: 'Family support', countsAsIncome: true, builtIn: 'FAMILY_SUPPORT' }]),
    setChoice: jest.fn(), clearChoice: jest.fn(), createKind: jest.fn(),
  },
  accountsApi: { list: jest.fn().mockResolvedValue([{ id: 'a-1', name: 'HDFC Savings' }]) },
  categoriesApi: { list: jest.fn(), options: jest.fn().mockResolvedValue({ icons: [], colors: [] }) },
  // Ask Fyn's ready answers are off unless a test says so.
  entitlementsApi: { mine: jest.fn().mockResolvedValue({ planCode: 'FREE', features: {} }) },
  // Getting-started checklist dwell timer (D-onboarding) -- default to "no REVIEW_TRANSACTIONS
  // item in the response" so it never fires in tests that don't care about it.
  onboardingApi: {
    getChecklist: jest.fn().mockResolvedValue({ items: [], completedCount: 0, totalCount: 6 }),
    completeChecklistItem: jest.fn().mockResolvedValue(undefined),
  },
  // Trips (people spec Part 16): a payment is in no event unless a test says so.
  eventsApi: { ofBill: jest.fn().mockResolvedValue(null), list: jest.fn().mockResolvedValue([]) },
  // Shared payments: no shares and no person unless a test says so.
  peopleApi: {
    billShares: jest.fn().mockResolvedValue([]),
    paymentPeople: jest.fn().mockRejectedValue(new Error('404')),
    link: jest.fn(), suggestions: jest.fn().mockResolvedValue({ items: [], expected: [] }), addEntry: jest.fn(),
    // The tag question (relationships spec §5.6): no one person unless a test says so.
    personOf: jest.fn().mockRejectedValue(new Error('not one payee')), person: jest.fn(),
    setRelationship: jest.fn().mockResolvedValue({ filed: 0, undoId: null }),
    spendingAdjustments: jest.fn(),
  },
}));

jest.mock('../lib/invalidateFinancialData', () => ({
  invalidateFinancialData: jest.fn(),
}));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));

// React Native's jest setup reports a font scale of 2, which is "large text" to this screen: rows
// lose their avatar and the controls stack. These tests describe the ordinary layout; the one that
// is about large text turns it on.
jest.mock('../lib/useLargeFontScale', () => ({ ...jest.requireActual('../lib/useLargeFontScale'), useLargeFontScale: jest.fn(() => false) }));
const { useLargeFontScale } = jest.requireMock('../lib/useLargeFontScale');

const transactions = transactionsApi as jest.Mocked<typeof transactionsApi>;
const categories = categoriesApi as jest.Mocked<typeof categoriesApi>;

function txn(over: Partial<Transaction> = {}): Transaction {
  const description = over.description ?? 'Grocery run';
  return {
    id: 't-1',
    date: '2026-07-14',
    description,
    // As the server derives it: the description in lower case, punctuation gone, four words at
    // most. The row is titled from the two together (lib/ledgerRows rowTitle), so a test that sets
    // only `description` still finds it as the title.
    merchant: description.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 4).join(' '),
    amount: -1250,
    type: 'EXPENSE',
    category: 'Food',
    accountId: 'a-1',
    accountName: 'HDFC Savings',
    needsCategoryReview: false,
    recurring: false,
    categoryManuallySet: false,
    ...over,
  } as Transaction;
}

function page(content: Transaction[], over: Record<string, unknown> = {}) {
  return {
    content,
    page: 0,
    size: 20,
    totalElements: content.length,
    totalPages: content.length ? 1 : 0,
    ...over,
  };
}

// Tracked so afterEach can unmount every screen a test rendered -- gcTime: 0 on the client cancels
// each query's own GC timer, but a MOUNTED useQuery's stale-timeout (@tanstack/query-core's
// QueryObserver#updateStaleTimeout) is scheduled on every successful fetch independently of
// gcTime, and is only cancelled by the observer's own destroy(), which happens on unmount -- not by
// gcTime, and not by queryClient.clear() (Query#destroy() never touches its observers). This file
// had none of that: no afterEach, no explicit unmount in ~30 of its ~32 tests. Confirmed as a real,
// referenced timer surviving to the end of a full CI run via a Node diagnostic report (SIGUSR2
// mid-hang), on two separate runs, both times with a creation timestamp landing inside this exact
// file's own test block.
const activeScreens: { unmount: () => void }[] = [];
let lastQueryClient: QueryClient;
function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  lastQueryClient = queryClient;
  // ToastProvider as App.tsx mounts it: the screen confirms a change, and reports a failed one, there.
  const result = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <LedgerScreen />
      </ToastProvider>
    </QueryClientProvider>
  );
  activeScreens.push(result);
  return result;
}

/** Opens the search box, and types into it unless it is only to be opened. */
function searchFor(text?: string) {
  fireEvent.press(screen.getByRole('button', { name: 'Search transactions' }));
  if (text !== undefined) fireEvent.changeText(screen.getByLabelText('Search transactions'), text);
}

/** Puts on a filter that only the sheet behind "More" has. */
function showInternational() {
  fireEvent.press(screen.getByRole('button', { name: /^More filters/ }));
  fireEvent.press(screen.getByText('International'));
}

const asked = () => transactions.search.mock.calls.map(([f]) => f);

/** A scroll event with everything the list reads from one. */
function scrollListTo(y: number) {
  fireEvent.scroll(screen.getByTestId('ledger-list'), {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 390, height: 4000 },
      layoutMeasurement: { width: 390, height: 800 },
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  useLargeFontScale.mockReturnValue(false);
  mockRouteParams = undefined;
  categories.list.mockResolvedValue([
    { id: 'c-1', name: 'Food', isSystem: true, icon: 'utensils', color: 'orange' },
    { id: 'c-2', name: 'Travel', isSystem: true, icon: 'plane', color: 'blue' },
  ] as never);
  transactions.summary.mockResolvedValue(someTotals());
  transactions.quickSort.mockResolvedValue({ questions: [], waitingTotal: 0, rest: { questions: 0 } } as never);
  jest.mocked(accountsApi.list).mockResolvedValue([{ id: 'a-1', name: 'HDFC Savings', bank: { shortName: 'HDFC' } }] as never);
  jest.mocked(peopleApi.spendingAdjustments).mockResolvedValue({ sharedByBill: {} } as never);
});

afterEach(() => {
  // .unmount() is safe to call again on the one test that already unmounts one of its two screens
  // mid-test -- react-test-renderer no-ops on an already-unmounted tree.
  activeScreens.splice(0).forEach((r) => r.unmount());
  onlineManager.setOnline(true);
});

describe('the three outcomes stay distinguishable', () => {
  it('succeeded with no rows: offers the import prompt', async () => {
    transactions.search.mockResolvedValue(page([]) as never);

    renderScreen();

    expect(await screen.findByText('No payments yet')).toBeTruthy();
    // A genuine zero is not a failure and must never be dressed as one.
    expect(screen.queryByText("We couldn't load your transactions")).toBeNull();
  });

  it('succeeded with rows: shows them', async () => {
    transactions.search.mockResolvedValue(page([txn(), txn({ id: 't-2', description: 'Salary' })]) as never);

    renderScreen();

    expect(await screen.findByText('Grocery run')).toBeTruthy();
    expect(screen.getByText('Salary')).toBeTruthy();
    expect(screen.queryByText('No payments yet')).toBeNull();
    expect(screen.queryByText("We couldn't load your transactions")).toBeNull();
  });

  it('failed: says so, and never claims the ledger is empty', async () => {
    transactions.search.mockRejectedValue(new Error('Network Error'));

    renderScreen();

    expect(await screen.findByText("We couldn't load your transactions")).toBeTruthy();
    // The regression this file exists for.
    expect(screen.queryByText('No payments yet')).toBeNull();
    expect(screen.queryByText(/Import a statement to get started/i)).toBeNull();
  });

  it('a failed request and an empty one do not render the same thing', async () => {
    // Renders both in one test so the assertion is the difference itself. A refactor that collapses
    // them fails here even when each branch looks individually reasonable.
    transactions.search.mockResolvedValue(page([]) as never);
    const ok = renderScreen();
    await screen.findByText('No payments yet');
    const emptyShowedError = screen.queryByText("We couldn't load your transactions") !== null;
    ok.unmount();

    transactions.search.mockRejectedValue(new Error('Network Error'));
    renderScreen();
    await screen.findByText("We couldn't load your transactions");
    const failureShowedEmpty = screen.queryByText('No payments yet') !== null;

    expect(emptyShowedError).toBe(false);
    expect(failureShowedEmpty).toBe(false);
  });
});

describe('retry', () => {
  it('issues a NEW request rather than re-rendering the error', async () => {
    transactions.search.mockRejectedValueOnce(new Error('Network Error'));

    renderScreen();
    await screen.findByText("We couldn't load your transactions");
    expect(transactions.search).toHaveBeenCalledTimes(1);

    transactions.search.mockResolvedValue(page([txn({ description: 'Recovered row' })]) as never);
    fireEvent.press(screen.getByText(/Try again/i));

    // The property that matters: the network was hit again. A button that only re-renders the
    // error state is worse than no button, because it looks like it did something.
    await waitFor(() => expect(transactions.search).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Recovered row')).toBeTruthy();
    expect(screen.queryByText("We couldn't load your transactions")).toBeNull();
  });
});

describe('a failure while paging', () => {
  it('keeps the rows already on screen instead of blanking the list', async () => {
    // First page succeeds and reports a second page exists; the second fails.
    transactions.search
      .mockResolvedValueOnce(page([txn({ description: 'First page row' })], { totalPages: 2, totalElements: 40 }) as never)
      .mockRejectedValueOnce(new Error('Network Error'));

    renderScreen();
    const list = await screen.findByText('First page row');
    expect(list).toBeTruthy();

    fireEvent(screen.getByTestId('ledger-list'), 'onEndReached');

    await waitFor(() => expect(screen.getByText("Couldn't load more payments.")).toBeTruthy());
    // The whole point of separating this from the empty-state branch: what the user was already
    // reading must survive a failed page.
    expect(screen.getByText('First page row')).toBeTruthy();
    expect(screen.queryByText('No payments yet')).toBeNull();
  });
});

describe('skeleton loading', () => {
  it('shows skeleton placeholder rows while the first page is loading, not a spinner', async () => {
    let resolveSearch: (value: unknown) => void = () => {};
    transactions.search.mockReturnValue(new Promise((resolve) => { resolveSearch = resolve as typeof resolveSearch; }));

    renderScreen();

    // The list itself now mounts immediately (its chrome -- search, filters, summary -- lives in
    // ListHeaderComponent so it scrolls with the rest of the content instead of sitting fixed
    // above a separate loading view); it's the skeleton rows rendered as its content, via
    // ListEmptyComponent, that signal the loading state -- not a spinner, and not the list's own
    // absence.
    expect(screen.getAllByTestId('skeleton-transaction-row', { hidden: true }).length).toBeGreaterThan(0);
    expect(screen.getByTestId('ledger-list')).toBeTruthy();

    await act(async () => resolveSearch(page([])));
  });
});

describe('DEFAULT_LEDGER_FILTERS export (for Dashboard prefetch)', () => {
  it('matches exactly what a fresh mount searches with', async () => {
    transactions.search.mockResolvedValue(page([]) as never);

    renderScreen();

    await screen.findByText('No payments yet');
    expect(transactions.search).toHaveBeenCalledWith({ ...DEFAULT_LEDGER_FILTERS, page: 0 });
  });
});

/**
 * A page number counts rows from the top of the list. A transaction added or deleted on the server
 * between two page requests (an import finishing, an edit on another device) shifts every later
 * page by one row, so the next page repeated a row or stepped over one. The list now names the last
 * row it holds and the server continues from there.
 */
describe('paging continues from the last row held', () => {
  it('asks for the rows after the last one on screen when the list reaches its end', async () => {
    transactions.search
      .mockResolvedValueOnce(page(
        [txn({ id: 't-1', description: 'First row' }), txn({ id: 't-2', description: 'Second row' })],
        { totalPages: 2, totalElements: 3 },
      ) as never)
      .mockResolvedValueOnce(page([txn({ id: 't-3', description: 'Third row' })], { totalElements: 1 }) as never);

    renderScreen();
    await screen.findByText('Second row');
    fireEvent(screen.getByTestId('ledger-list'), 'onEndReached');

    expect(await screen.findByText('Third row')).toBeTruthy();
    // The page number still goes along: a server that does not know `after` pages by it.
    expect(transactions.search).toHaveBeenLastCalledWith({ ...DEFAULT_LEDGER_FILTERS, page: 1, after: 't-2' });
  });

  it('stops when the server says nothing is left after that row', async () => {
    transactions.search
      .mockResolvedValueOnce(page([txn({ id: 't-1' })], { totalPages: 2, totalElements: 2 }) as never)
      // Continued from a row, the server describes what is left: always page 0 of the remainder.
      .mockResolvedValueOnce(page([txn({ id: 't-2', description: 'Last row' })], { page: 0, totalPages: 1, totalElements: 1 }) as never);

    renderScreen();
    await screen.findByText('Grocery run');
    fireEvent(screen.getByTestId('ledger-list'), 'onEndReached');
    await screen.findByText('Last row');
    fireEvent(screen.getByTestId('ledger-list'), 'onEndReached');

    await waitFor(() => expect(transactions.search).toHaveBeenCalledTimes(2));
  });
});

describe('long-press haptic', () => {
  it('acknowledges the long press with an impact haptic before offering to delete', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await waitFor(() => screen.getByText('Grocery run'));

    fireEvent(screen.getByRole('button', { name: /Grocery run/ }), 'longPress');

    expectHaptics({ impact: 1 });
  });
});

describe('pull to refresh', () => {
  const pull = () => act(async () => { await screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });

  it('asks for the payments and for what they add up to, with one impact', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    transactions.search.mockClear();
    transactions.summary.mockClear();
    await pull();
    expect(transactions.search).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(transactions.summary.mock.calls.map(([, by]) => by).sort()).toEqual(['day', 'month']));
    expectHaptics({ impact: 1 });
  });

  it('says so when it failed, and keeps the payments', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    transactions.search.mockRejectedValue(new Error('down'));
    await pull();
    expect(within(await screen.findByTestId('toast')).getByText("We couldn't refresh. Showing what was last loaded.")).toBeTruthy();
    expect(screen.getByText('Grocery run')).toBeTruthy();
  });

  it('says so when only the totals failed: they no longer fit the payments', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    transactions.summary.mockRejectedValue(new Error('down'));
    await pull();
    expect(await screen.findByTestId('toast')).toBeTruthy();
  });

  it('with no connection ends at once and says so', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    onlineManager.setOnline(false);
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(await screen.findByTestId('toast')).toBeTruthy();
    expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });

  it('reads the rest of what the screen shows again too', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    const rest = [jest.mocked(accountsApi.list), jest.mocked(peopleApi.spendingAdjustments), transactions.quickSort];
    rest.forEach((m) => m.mockClear());
    await pull();
    await waitFor(() => rest.forEach((m) => expect(m).toHaveBeenCalledTimes(1)));
  });
});

/** Confirms the last Alert.alert(...) call and runs its destructive button's onPress. */
async function confirmLastAlert(alertSpy: jest.SpyInstance, label: string) {
  const buttons = alertSpy.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[];
  await act(async () => { buttons.find((b) => b.text === label)!.onPress!(); });
}

describe('deleting from the list', () => {
  it('does not close the details of another payment opened while it runs', async () => {
    const alertSpy = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    let resolveRemove: () => void = () => {};
    transactions.search.mockResolvedValue(page([txn(), txn({ id: 't-2', description: 'Book shop' })]) as never);
    transactions.remove.mockReturnValue(new Promise((resolve) => { resolveRemove = () => resolve(undefined as never); }));
    renderScreen();
    fireEvent(await screen.findByTestId('payment-t-1'), 'longPress');
    await confirmLastAlert(alertSpy, 'Delete');
    fireEvent.press(screen.getByText('Book shop'));
    await act(async () => resolveRemove());
    expect(screen.getByText('Payment')).toBeTruthy();
    alertSpy.mockRestore();
  });

  it('keeps showing a second delete after the first one ends', async () => {
    const alertSpy = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    const ends: (() => void)[] = [];
    transactions.search.mockResolvedValue(page([txn(), txn({ id: 't-2', description: 'Book shop' })]) as never);
    transactions.remove.mockImplementation(() => new Promise((resolve) => { ends.push(() => resolve(undefined as never)); }));
    renderScreen();
    fireEvent(await screen.findByTestId('payment-t-1'), 'longPress');
    await confirmLastAlert(alertSpy, 'Delete');
    fireEvent(screen.getByTestId('payment-t-2'), 'longPress');
    await confirmLastAlert(alertSpy, 'Delete');
    await act(async () => ends[0]());
    expect(screen.getByTestId('row-deleting-t-2')).toBeTruthy();
    await act(async () => ends[1]());
    alertSpy.mockRestore();
  });

});

describe('a long press', () => {
  it('still offers delete: tap and long-press stay different actions on the same row', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);

    renderScreen();
    fireEvent(await screen.findByText('Grocery run'), 'longPress');

    // The detail sheet must NOT have opened -- a long-press that also fired the tap handler would
    // put a delete confirmation on top of (or under) it.
    expect(screen.queryByText('Payment')).toBeNull();
    expectHaptics({ impact: 1 });
  });
});

/**
 * Track C/C4: a drill-through arriving from a donut legend row, a budget card, an insight/mover
 * row, or a report's category breakdown. This tab stays mounted like every other one, so the
 * nonce/re-arrival tests below matter for the same reason ImportScreen's own reimport-arrival
 * tests do -- a second drill-through must be told apart from the first still sitting in state.
 */
// What each link asks for is in transactions/useLedgerView.test.tsx; these are what the screen shows of it.
describe('arriving from another screen', () => {
  const link = (over: Partial<LedgerDrillThroughFilters> = {}): LedgerDrillThroughFilters => ({ label: 'Dining', nonce: 1, ...over });
  const AUGUST = { dateFrom: '2026-08-01', dateTo: '2026-08-31' };
  const again = (view: ReturnType<typeof renderScreen>) => view.rerender(
    <QueryClientProvider client={lastQueryClient}><ToastProvider><LedgerScreen /></ToastProvider></QueryClientProvider>
  );

  it('asks only for what the link names, and says so on the card and the filters', async () => {
    mockRouteParams = { filters: link({ categoryId: 'c-2', ...AUGUST }) };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Category: Travel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'August 2026. Choose dates' })).toBeTruthy();
    expect(asked()).toEqual([{ ...DEFAULT_LEDGER_FILTERS, categoryId: 'c-2', ...AUGUST, page: 0 }]);
  });

  // A search now would be the month WITHOUT its category: a wrong list on screen until the right one replaced it.
  it('holds the list, showing none of the month, until a category given by name is known', async () => {
    mockRouteParams = { filters: link({ categoryName: 'Travel', ...AUGUST }) };
    transactions.search.mockImplementation((async (f: { categoryId?: string }) => page([
      txn({ id: f.categoryId ? 't-cat' : 't-month', description: f.categoryId ? 'Flight to Goa' : 'Month wide row' }),
    ])) as never);
    let resolveList!: (v: unknown) => void;
    categories.list.mockReturnValue(new Promise((res) => { resolveList = res; }) as never);
    renderScreen();
    await act(async () => {});
    expect(asked()).toEqual([]);
    expect(screen.getByLabelText('Loading the totals')).toBeTruthy();

    await act(async () => resolveList([{ id: 'c-2', name: 'Travel', isSystem: true, icon: 'plane', color: 'blue' }]));
    expect(await screen.findByText('Flight to Goa')).toBeTruthy();
    expect(asked().every((f) => f.categoryId === 'c-2')).toBe(true);
  });

  it('takes a filter off from its chip', async () => {
    mockRouteParams = { filters: link({ payeeOf: 'txn-1', label: 'Payments to RAVI K' }) };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByLabelText('Remove filter: Payments to RAVI K'));
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, page: 0 }));
    expect(screen.queryByLabelText('Remove filter: Payments to RAVI K')).toBeNull();
  });

  // This tab stays mounted under the person page, so its chip must follow a rename made there.
  it.each([
    ['one payee', { payeeOf: 'txn-1', incoming: false, label: 'Payments to RAVI K' }, 'Payments to Bablu'],
    ['one person', { personOf: 'txn-9', label: 'Payments with RAVI K' }, 'Payments with Bablu'],
  ])('the chip of %s takes a name given after it was set', async (_, over, after) => {
    mockRouteParams = { filters: link({ payeeKey: 'vpa:ravi', nonce: Date.now(), ...over }) };
    transactions.search.mockResolvedValue(page([]) as never);
    renderScreen();
    await screen.findByLabelText(`Remove filter: ${over.label}`);
    const read = (label: string, at: number) => act(async () => {
      lastQueryClient.setQueryData(['people', 'person', 'vpa:ravi'], { personKey: 'vpa:ravi', label }, { updatedAt: at });
      await new Promise((r) => setTimeout(r, 20)); // react-query tells its watchers on a later tick
    });
    await read('Old name', Date.now() - 60_000);
    expect(screen.getByLabelText(`Remove filter: ${over.label}`)).toBeOnTheScreen();
    await read('Bablu', Date.now() + 1000);
    expect(screen.getByLabelText(`Remove filter: ${after}`)).toBeOnTheScreen();
  });

  // "See all 14" promises exactly that payee's 14 payments, so a filter left on must not narrow them further.
  it('drops filters left on from before', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    const view = renderScreen();
    await screen.findByText('Grocery run');
    showInternational();
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ international: true }));

    mockRouteParams = { filters: link({ personOf: 'txn-9', nonce: 2 }) };
    again(view);
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, personOf: 'txn-9', page: 0 }));
  });

  // Home's "See all" means every payment. A tap on the tab itself keeps the list as it was left.
  it('for everything drops what an earlier visit left on, once', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    mockRouteParams = { filters: link({ personOf: 'txn-9', label: 'Payments with Ravi' }) };
    const view = renderScreen();
    await screen.findByLabelText('Remove filter: Payments with Ravi');

    mockRouteParams = { everything: 2 };
    again(view);
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, page: 0 }));

    // The same params stay on the tab: they are not a new arrival.
    fireEvent.press(screen.getByRole('button', { name: 'Money in' }));
    again(view);
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ type: 'INCOME' }));
  });

  it('starts the list at its top', async () => {
    const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    transactions.search.mockResolvedValue(page([txn()]) as never);
    const view = renderScreen();
    await screen.findByText('Grocery run');
    scrollToOffset.mockClear();
    mockRouteParams = { filters: link({ categoryId: 'c-1', nonce: 2 }) };
    again(view);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    scrollToOffset.mockRestore();
  });

  it('fills the search box from a search, without bringing up the keyboard, and empties it for a link with none', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    mockRouteParams = { filters: link({ keyword: 'Myntra' }) };
    const view = renderScreen();
    const box = screen.getByDisplayValue('Myntra');
    expect(box.props.autoFocus).toBe(false);
    await waitFor(() => expect(asked()).toEqual([{ ...DEFAULT_LEDGER_FILTERS, keyword: 'Myntra', page: 0 }]));

    mockRouteParams = { filters: link({ categoryId: 'c-1', nonce: 2 }) };
    again(view);
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, categoryId: 'c-1', page: 0 }));
    expect(screen.queryByDisplayValue('Myntra')).toBeNull();
    expect(screen.getByRole('header', { name: 'Transactions' })).toBeTruthy();
  });
});

// D3 (Track D security cleanup). Transaction descriptions/amounts are as screenshot-attractive
// as anything on the Dashboard or Accounts screen, which already guard against this.
describe('screen capture protection (Track D/D3)', () => {
  it('calls usePreventScreenCapture on mount', () => {
    transactions.search.mockResolvedValue(page([]) as never);

    renderScreen();

    expect(usePreventScreenCapture).toHaveBeenCalled();
  });
});

describe('getting-started checklist dwell timer', () => {
  beforeEach(() => {
    transactions.search.mockResolvedValue(page([]) as never);
  });

  it('marks REVIEW_TRANSACTIONS complete after a 1.5s dwell', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    (onboardingApi.getChecklist as jest.Mock).mockResolvedValue({
      items: [{ key: 'REVIEW_TRANSACTIONS', completed: false }], completedCount: 0, totalCount: 6,
    });

    renderScreen();

    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    await act(async () => { await jest.advanceTimersByTimeAsync(1500); });

    expect(onboardingApi.completeChecklistItem).toHaveBeenCalledWith('REVIEW_TRANSACTIONS');
    jest.useRealTimers();
  });

  it('does not fire if the item is already complete', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    (onboardingApi.getChecklist as jest.Mock).mockResolvedValue({
      items: [{ key: 'REVIEW_TRANSACTIONS', completed: true }], completedCount: 1, totalCount: 6,
    });

    renderScreen();

    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    await act(async () => { await jest.advanceTimersByTimeAsync(1500); });

    expect(onboardingApi.completeChecklistItem).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});

describe('adding a payment', () => {
  it('opens Add Transaction from the header button', async () => {
    transactions.search.mockResolvedValue(page([]) as never);

    renderScreen();
    await screen.findByText('Transactions');
    fireEvent.press(screen.getByLabelText('Add transaction'));

    // The sheet's own title and its button; the header's has no words.
    expect(await screen.findAllByText('Add transaction')).toHaveLength(2);
  });

});

describe('a second tap on this screen\'s tab', () => {
  // The library's useScrollToTop scrolls the list it is given back to the top when the tab that is
  // already open is pressed again (and only then). This checks the screen hands it its list.
  it('scrolls the screen back to the top: the list is handed to useScrollToTop', async () => {
    (useScrollToTop as jest.Mock).mockClear();
    renderScreen();
    await waitFor(() => {
      const calls = (useScrollToTop as jest.Mock).mock.calls;
      expect(calls.length).toBeGreaterThan(0);
      expect(typeof calls[calls.length - 1][0].current?.scrollToOffset).toBe('function');
    });
  });
});

describe('LedgerScreen first load', () => {
  it('reads as one "Loading" region to a screen reader during the first load', () => {
    transactions.search.mockReturnValue(never());
    renderScreen();
    expectSkeletonNotSpinner();
  });
});

describe('what is shown', () => {
  const OCTOBER = { dateFrom: '2026-10-01', dateTo: '2026-10-31' };

  it('opens on all dates, with one set of filters for the list, the card and the days', async () => {
    transactions.search.mockResolvedValue(page([txn({ date: '2026-07-14' }), txn({ id: 't-2', date: '2026-07-02', description: 'Tea' })]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    expect(screen.getByRole('button', { name: 'All dates. Choose dates' })).toBeTruthy();
    expect(asked()).toEqual([{ ...DEFAULT_LEDGER_FILTERS, page: 0 }]);
    await waitFor(() => expect(transactions.summary.mock.calls).toEqual([[{}, 'month'], [{ dateFrom: '2026-07-02', dateTo: '2026-07-14' }, 'day']]));
  });

  it('asks for the list and every total again when one filter changes', async () => {
    mockRouteParams = { filters: { label: 'x', nonce: 1, ...OCTOBER } };
    transactions.search.mockResolvedValue(page([txn({ date: '2026-10-14' })]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    transactions.summary.mockClear();
    fireEvent.press(screen.getByRole('button', { name: 'Money out' }));
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ type: 'EXPENSE', ...OCTOBER }));
    await waitFor(() => expect(transactions.summary).toHaveBeenCalled());
    for (const [f] of transactions.summary.mock.calls) expect(f).toMatchObject({ type: 'EXPENSE', ...OCTOBER });
  });

  it('says how far the statements go', async () => {
    jest.mocked(accountsApi.list).mockResolvedValue([
      { id: 'a-1', name: 'HDFC Savings', bank: { shortName: 'HDFC' }, lastStatementPeriodEnd: '2026-10-12' },
    ] as never);
    mockRouteParams = { filters: { label: 'x', nonce: 1, ...OCTOBER } };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    expect(await screen.findByText(/^October is not complete\. Statements go up to 12 Oct( 2026)? for HDFC Savings\.$/)).toBeTruthy();
  });

  it("writes the row's own share of a bill from the server", async () => {
    jest.mocked(peopleApi.spendingAdjustments).mockResolvedValue({ sharedByBill: { 't-1': 800 } } as never);
    transactions.search.mockResolvedValue(page([txn({ amount: 1250 })]) as never);
    renderScreen();
    expect(await screen.findByText(/Your share ₹450/)).toBeTruthy();
  });

  it('opens the category picker from the tile, without the details', async () => {
    transactions.search.mockResolvedValue(page([txn({ categoryId: 'c-1' } as never)]) as never);
    renderScreen();
    fireEvent.press(await screen.findByTestId('category-of-t-1'));
    expect(await screen.findByLabelText('Search categories')).toBeTruthy();
    expect(screen.queryByText('Payment')).toBeNull();
  });

  it('counts what waits to be sorted, and opens Quick sort', async () => {
    transactions.quickSort.mockResolvedValue({ questions: [{}, {}], waitingTotal: 0, rest: { questions: 3 } } as never);
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: '5 payees to sort' }));
    expect(transactions.quickSort).toHaveBeenCalledWith(true);
    expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'CategoryReview', initial: false });
  });

  it('explains what is counted from the card', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'What is counted?' }));
    expect(screen.getByRole('header', { name: 'What is counted?' })).toBeTruthy();
  });

  it('puts the loading, failed and empty states in a card', async () => {
    transactions.search.mockResolvedValue(page([]) as never);
    renderScreen();
    expect(screen.getByTestId('ledger-state-card')).toBeTruthy();
    await screen.findByText('No payments yet');
    expect(screen.getByTestId('ledger-state-card')).toBeTruthy();
  });

  it('starts the list below the status bar, so the refresh spinner is not hidden under it', async () => {
    const insets = require('react-native-safe-area-context').useSafeAreaInsets() as { top: number };
    insets.top = 59;
    try {
      transactions.search.mockResolvedValue(page([txn()]) as never);
      renderScreen();
      await screen.findByText('Grocery run');
      expect(screen.getByTestId('ledger-list')).toHaveStyle({ marginTop: 59 });
      expect(StyleSheet.flatten(screen.getByTestId('ledger-list').props.contentContainerStyle).paddingTop).toBeUndefined();
      expect(screen.getByTestId('ledger-pinned-bar')).toHaveStyle({ top: 0, height: 59 + 54 });
    } finally {
      insets.top = 0;
    }
  });

  it('lists once a row the server returned on two pages', async () => {
    const repeated = txn({ id: 't-rep', description: 'Rent' });
    transactions.search
      .mockResolvedValueOnce(page([txn({ id: 't-a', description: 'Tea' }), repeated], { totalPages: 2, totalElements: 3 }) as never)
      .mockResolvedValueOnce(page([repeated, txn({ id: 't-b', description: 'Bus' })], { page: 1, totalPages: 2, totalElements: 3 }) as never);
    renderScreen();
    await screen.findByText('Rent');
    fireEvent(screen.getByTestId('ledger-list'), 'endReached');
    expect(await screen.findByText('Bus')).toBeTruthy();
    expect(screen.getAllByText('Rent')).toHaveLength(1);
  });

  it('writes the headings again once the day has changed', async () => {
    jest.useFakeTimers({ now: new Date(2026, 6, 14, 23, 59), doNotFake: ['queueMicrotask', 'setTimeout', 'setInterval', 'setImmediate'] });
    try {
      transactions.search.mockResolvedValue(page([txn({ date: '2026-07-14' })]) as never);
      renderScreen();
      expect(await screen.findByText('Today')).toBeTruthy();
      jest.setSystemTime(new Date(2026, 6, 15, 0, 1));
      scrollListTo(300); // anything that draws the screen
      expect(await screen.findByText('Yesterday')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('the small bar', () => {
  const shownBar = () => screen.queryByRole('button', { name: /^October 2026, Travel/ });
  async function openOctober() {
    mockRouteParams = { filters: { label: 'x', nonce: 1, categoryId: 'c-2', dateFrom: '2026-10-01', dateTo: '2026-10-31' } };
    transactions.summary.mockResolvedValue(someTotals({ spending: 6240 }));
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
  }

  it('says what is shown and what it adds up to once the title is under it, and goes to the top', async () => {
    const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    await openOctober();
    scrollListTo(8);
    expect(shownBar()).toBeNull();
    scrollListTo(20);
    expect(screen.getByText('October 2026, Travel')).toBeTruthy();
    expect(within(shownBar()!).getByText('₹6,240 spent')).toBeTruthy();
    scrollToOffset.mockClear();
    fireEvent.press(shownBar()!);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    scrollToOffset.mockRestore();
  });

  it('goes away at the top, and during a pull to refresh', async () => {
    await openOctober();
    scrollListTo(300);
    expect(shownBar()).toBeTruthy();
    scrollListTo(0);
    expect(shownBar()).toBeNull();
    scrollListTo(-80);
    expect(shownBar()).toBeNull();
    // "Never while scrolling" (haptics table).
    expectHaptics({});
  });

  it('opens the search box at the top of the list', async () => {
    const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    await openOctober();
    scrollListTo(300);
    fireEvent.press(screen.getAllByRole('button', { name: 'Search transactions' }).at(-1)!);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    expect(screen.getByPlaceholderText('Name, amount or reference')).toBeTruthy();
    scrollToOffset.mockRestore();
  });

  it('has no amount while the totals are not known', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    transactions.summary.mockRejectedValue(new Error('down'));
    renderScreen();
    await screen.findByText('Grocery run');
    scrollListTo(300);
    expect(screen.getByTestId('ledger-pinned-bar')).toHaveTextContent(/^All dates[^₹]*$/);
  });
});

describe("Android's back button", () => {
  const pressed: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  const back = () => { let used: unknown = false; act(() => { used = pressed.at(-1)?.({} as never) ?? false; }); return used; };
  beforeEach(() => {
    pressed.length = 0;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, run) => {
      pressed.push(run);
      return { remove: () => { pressed.splice(pressed.indexOf(run), 1); } } as never;
    });
  });
  afterEach(() => jest.mocked(BackHandler.addEventListener).mockRestore());

  it('goes up one period at a time, then leaves the tab', async () => {
    mockRouteParams = { filters: { label: 'x', nonce: 1, dateFrom: '2026-10-12', dateTo: '2026-10-12' } };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    expect(back()).toBe(true);
    expect(screen.getByRole('button', { name: 'October 2026. Choose dates' })).toBeTruthy();
    expect(back()).toBe(true);
    expect(screen.getByRole('button', { name: 'All dates. Choose dates' })).toBeTruthy();
    expect(back()).toBe(false);
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, page: 0 }));
  });

  it('starts what it goes back to at its top', async () => {
    const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    mockRouteParams = { filters: { label: 'x', nonce: 1, dateFrom: '2026-10-01', dateTo: '2026-10-31' } };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    scrollListTo(900);
    scrollToOffset.mockClear();
    back();
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    scrollToOffset.mockRestore();
  });

  it('first closes a search opened by hand, and puts its dates back', async () => {
    mockRouteParams = { filters: { label: 'x', nonce: 1, dateFrom: '2026-10-01', dateTo: '2026-10-31' } };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    searchFor('swiggy');
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ keyword: 'swiggy' }));
    expect(back()).toBe(true);
    expect(screen.getByRole('header', { name: 'Transactions' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'October 2026. Choose dates' })).toBeTruthy();
  });

  it('is left to a sheet that is open', async () => {
    mockRouteParams = { filters: { label: 'x', nonce: 1, dateFrom: '2026-10-01', dateTo: '2026-10-31' } };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    fireEvent.press(screen.getByRole('button', { name: /^More filters/ }));
    expect(back()).toBe(false);
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    fireEvent.press(screen.getByText('Grocery run'));
    await screen.findByText('Payment');
    expect(back()).toBe(false);
  });
});

describe('searching', () => {
  // With the keyboard up, the list's default swallowed the first tap on a result to close the
  // keyboard (seen on the iOS simulator): finding a payment took two taps.
  it('lets the first tap on a result open it while the keyboard is up, and closes the keyboard on scroll', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    const list = screen.UNSAFE_getByType(FlatList);
    expect(list.props.keyboardShouldPersistTaps).toBe('handled');
    expect(list.props.keyboardDismissMode).toBe('on-drag');
  });

  // With the tap now reaching the row, the search box kept its focus behind the details sheet, and
  // the keyboard came back over half the list when the sheet closed (iOS simulator).
  it('puts the keyboard away when a result is opened', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByText('Grocery run'));
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();
  });

  it('opens the box with the keyboard, and Cancel puts the title and the dates back', async () => {
    mockRouteParams = { filters: { label: 'x', nonce: 1, dateFrom: '2026-10-01', dateTo: '2026-10-31' } };
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    searchFor();
    const box = screen.getByLabelText('Search transactions');
    expect(box.props).toMatchObject({ autoFocus: true, returnKeyType: 'search' });
    fireEvent.changeText(box, 'swiggy');
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, keyword: 'swiggy', page: 0 }));
    fireEvent.press(screen.getByRole('button', { name: 'Cancel search' }));
    expect(screen.getByRole('header', { name: 'Transactions' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'October 2026. Choose dates' })).toBeTruthy();
  });

  it('stays open when the words are cleared, whether typed here or brought by a link', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    mockRouteParams = { filters: { label: 'x', nonce: 1, keyword: 'Myntra' } };
    renderScreen();
    await screen.findByText('Grocery run');
    fireEvent.press(screen.getByLabelText('Clear search'));
    await waitFor(() => expect(asked().at(-1)).toEqual({ ...DEFAULT_LEDGER_FILTERS, page: 0 }));
    expect(screen.getByLabelText('Search transactions').props.value).toBe('');
    expect(screen.queryByLabelText('Clear search')).toBeNull();
  });
});

describe('money with people, from the detail sheet', () => {
  const credit = (over: Partial<Transaction> = {}) => txn({
    id: 'c-1', description: 'Flatmate share', type: 'INCOME', amount: 9000, date: '2026-10-04',
    reconciliationStatus: 'OK', counterpartyType: 'PERSON', categoryName: 'Rent', ...over,
  } as Partial<Transaction>);

  it('"Share of a bill" closes the details and opens the bill picker for that credit', async () => {
    transactions.search.mockResolvedValue(page([credit()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByText('Flatmate share'));
    fireEvent.press(await screen.findByRole('button', { name: 'Share of a bill' }));
    expect(await screen.findByText('Share of which bill?')).toBeTruthy();
    expect(screen.queryByText('Payment')).toBeNull();
    // The picker looks up the bills around the credit.
    await waitFor(() => expect(transactions.search).toHaveBeenCalledWith(expect.objectContaining({
      type: 'EXPENSE', dateFrom: '2026-09-20', dateTo: '2026-10-18',
    })));
  });

  it('"Ask Fyn" opens Fyn from this page', async () => {
    jest.mocked(entitlementsApi.mine).mockResolvedValueOnce({ planCode: 'FREE', planName: 'Free', features: { FYN_CHAT: true, FYN_ANSWERS: true } });
    transactions.search.mockResolvedValue(page([credit()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Ask Fyn' }));
    expect(mockNavigate).toHaveBeenLastCalledWith('Fyn', { place: { screen: 'transactions' }, nonce: expect.any(Number) });
  });

  it('"Ask Fyn" on a payment closes the details and opens Fyn with the question', async () => {
    jest.mocked(entitlementsApi.mine).mockResolvedValueOnce({ planCode: 'FREE', planName: 'Free', features: { FYN_CHAT: true, FYN_ANSWERS: true } });
    transactions.search.mockResolvedValue(page([credit({ type: 'EXPENSE', amount: -500, categoryId: 'c-1', categoryName: 'Shopping', reconciliationStatus: 'OK' })]) as never);
    renderScreen();
    fireEvent.press(await screen.findByText('Flatmate share'));
    // The page's own button, behind the sheet, has the same name.
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Ask Fyn' })).toHaveLength(2));
    fireEvent.press(screen.getAllByRole('button', { name: 'Ask Fyn' })[1]);
    await waitFor(() => expect(mockNavigate).toHaveBeenLastCalledWith('Fyn',
      { ask: expect.objectContaining({ categories: ['Shopping'] }), nonce: expect.any(Number) }));
    expect(screen.queryByText('Payment')).toBeNull();
  });

  it('"See <person>" opens their page', async () => {
    (peopleApi.paymentPeople as jest.Mock).mockResolvedValueOnce({
      trackable: true, person: { personKey: 'vpa:flatmate.a', label: 'Flatmate A' }, answer: null,
    });
    transactions.search.mockResolvedValue(page([credit()]) as never);
    renderScreen();
    fireEvent.press(await screen.findByText('Flatmate share'));
    fireEvent.press(await screen.findByRole('button', { name: 'See Flatmate A' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'Person', params: { personKey: 'vpa:flatmate.a' }, initial: false }));
    await waitFor(() => expect(screen.queryByText('Payment')).toBeNull());
  });

  it('"In <event>" closes the details and opens the trip (people spec Part 16)', async () => {
    const { eventsApi } = jest.requireMock('../api/endpoints');
    (eventsApi.ofBill as jest.Mock).mockResolvedValueOnce({ id: 'goa', name: 'Sample Goa trip', status: 'ACTIVE' });
    transactions.search.mockResolvedValue(page([{ ...credit(), id: 'bill-9', type: 'EXPENSE', description: 'Sample Shack', merchant: 'Sample Shack' } as Transaction]) as never);
    renderScreen();
    fireEvent.press(await screen.findByText('Sample Shack'));
    fireEvent.press(await screen.findByRole('button', { name: 'In Sample Goa trip' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'Event', params: { eventId: 'goa' }, initial: false }));
    await waitFor(() => expect(screen.queryByText('Payment')).toBeNull());
  });
});

describe('empty states that offer the next step', () => {
  it('offers Show everything when the filters match nothing, and it takes every one of them off', async () => {
    transactions.search.mockResolvedValue(page([]) as never);
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Money out' }));
    showInternational();
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ type: 'EXPENSE', international: true }));
    fireEvent.press(await screen.findByRole('button', { name: 'Show everything' }));
    await waitFor(() => expect(screen.queryByText('No payments match these filters')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Import a statement' })).toBeNull();
  });

  it('offers Import a statement on an empty ledger, which opens the Import tab, and no card or filters', async () => {
    transactions.search.mockResolvedValue(page([]) as never);
    transactions.summary.mockResolvedValue(someTotals({ count: 0, spending: 0, received: 0 }));
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Import a statement' }));
    expect(mockNavigate).toHaveBeenCalledWith('Import');
    // Recorded as every chosen route to Import is (scripts/check-nav-tracking-coverage.py).
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'What is counted?' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Money out' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search transactions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add transaction' })).toBeTruthy();
  });
});

// Typing in the search box stalled a slow Android phone for 100-400 ms a keystroke: each keystroke
// rendered this whole screen, and each pause in typing dropped the list to its loading state and
// built every row again when the results came.
describe('typing a search', () => {
  afterEach(() => jest.useRealTimers());

  it('renders only the search box on a keystroke, and the screen once typing pauses', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    searchFor('g');
    const barRenders = jest.spyOn(titleBar, 'PinnedBar');
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    transactions.search.mockClear();

    const box = screen.getByLabelText('Search transactions');
    fireEvent.changeText(box, 'gr');
    fireEvent.changeText(box, 'gro');

    expect(screen.getByDisplayValue('gro')).toBeTruthy();
    expect(barRenders).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(titleBar.SEARCH_DEBOUNCE_MS - 1); });
    expect(transactions.search).not.toHaveBeenCalled();

    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(barRenders).toHaveBeenCalled();
    // One search for what was typed, not one per keystroke.
    expect(asked().map((f) => [f.keyword, f.size])).toEqual([['gro', LEDGER_PAGE_SIZE]]);
    barRenders.mockRestore();
  });

  it('keeps the rows on screen while a typed search loads, then shows its results', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    let resolveSearch: (value: unknown) => void = () => {};
    transactions.search.mockReturnValue(new Promise((resolve) => { resolveSearch = resolve as typeof resolveSearch; }));
    transactions.summary.mockReturnValue(never());

    searchFor('rent');
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ keyword: 'rent' }));

    expect(screen.getByText('Grocery run')).toBeTruthy();
    expect(screen.queryByTestId('ledger-state-card')).toBeNull();
    // The kept rows are the previous search's, but no figure of it stays.
    expect(screen.getByLabelText('Loading the totals')).toBeTruthy();

    await act(async () => resolveSearch(page([txn({ id: 't-2', description: 'Rent October' })])));
    expect(await screen.findByText('Rent October')).toBeTruthy();
    expect(screen.queryByText('Grocery run')).toBeNull();
  });

  it('does not keep a search that found nothing: the next one loads instead of showing its empty state', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    transactions.search.mockResolvedValue(page([]) as never);
    searchFor('zzz');
    await screen.findByText('Nothing found for “zzz”');
    transactions.search.mockReturnValue(never());

    fireEvent.changeText(screen.getByLabelText('Search transactions'), 'zz');
    await waitFor(() => expect(asked().at(-1)).toMatchObject({ keyword: 'zz' }));

    expect(screen.queryByText(/Nothing found/)).toBeNull();
    expectSkeletonNotSpinner();
  });

  it('shows the loading state for any change other than the typed search', async () => {
    transactions.search.mockResolvedValue(page([txn()]) as never);
    renderScreen();
    await screen.findByText('Grocery run');
    transactions.search.mockReturnValue(never());
    fireEvent.press(screen.getByRole('button', { name: 'Money in' }));
    await waitFor(() => expect(screen.queryByText('Grocery run')).toBeNull());
    expectSkeletonNotSpinner();
  });

  it('drops a search still waiting when everything is asked for', async () => {
    transactions.search.mockResolvedValue(page([]) as never);
    renderScreen();
    await screen.findByText('No payments yet');
    fireEvent.press(screen.getByRole('button', { name: 'Money out' }));
    await screen.findByText('No payments match these filters');
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    searchFor('rent');
    fireEvent.press(screen.getByRole('button', { name: 'Show everything' }));
    await act(async () => { await jest.advanceTimersByTimeAsync(titleBar.SEARCH_DEBOUNCE_MS * 2); });
    expect(asked().some((f) => f.keyword)).toBe(false);
    expect(screen.queryByDisplayValue('rent')).toBeNull();
  });
});
