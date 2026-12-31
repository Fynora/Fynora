import type { ReactElement } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, dashboardApi, entitlementsApi, statementImportsApi } from '../api/endpoints';
import { SHEET_CLOSE_MS } from '../components/sheet/FaceSheet';
import { __activeShimmerCountForTests } from '../components/skeletons/Shimmer';
import { __resetAppAlertForTests } from '../lib/appAlert';
import { whichBankPromptKey } from '../lib/bankChoice';
import { safeStorage } from '../lib/safeStorage';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { primeReduceTransparency } from '../lib/useReduceTransparency';
import { aBank, aCard, anAccount, aSummary, notKnown } from '../test/accountData';
import { expectHaptics } from '../test/haptics';
import { expectSkeletonNotSpinner, never } from '../test/loadingStates';
import type { Account } from '../types';
import { AccountsScreen } from './AccountsScreen';

jest.mock('../api/endpoints', () => ({
  accountsApi: { list: jest.fn(), create: jest.fn(), update: jest.fn(), remove: jest.fn(), coverage: jest.fn() },
  banksApi: { list: jest.fn().mockResolvedValue([]) },
  dashboardApi: { summary: jest.fn() }, entitlementsApi: { mine: jest.fn() }, statementImportsApi: { listGroupedByAccount: jest.fn() },
}));
jest.mock('../lib/revenueCat', () => ({ playIntroOffer: jest.fn() }));
const mockTrack = jest.fn();
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: (...a: unknown[]) => mockTrack(...a) }));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
const mockTabs = jest.fn();
let mockFocused = true;
const mockNavigation = { getParent: () => ({ navigate: mockTabs }), navigate: jest.fn(), setOptions: jest.fn(), isFocused: () => mockFocused, addListener: jest.fn() };
let mockParams: { accountId?: string; nonce?: number } | undefined;
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation, useRoute: () => ({ params: mockParams }) }));

const api = jest.mocked(accountsApi);
const summaryApi = jest.mocked(dashboardApi.summary);
const planApi = jest.mocked(entitlementsApi.mine);
const plan = (planCode: string) => planApi.mockResolvedValue({ planCode, planName: null, features: {} } as never);

const salary = anAccount('a1', 'Salary account');
const joint = anAccount('a2', 'Joint', { ...notKnown });
const card = aCard('c1', 'Travel card', { balance: 1200 });
const shares = anAccount('i1', 'Shares', { accountType: 'INVESTMENT', balance: 90000 });
const imported = anAccount('a3', 'Bank statement', { bank: aBank('OTHER', null), statementsCount: 1, lastImportedAt: '2026-12-01T00:00:00Z' });

let tree: () => ReactElement;
let client: QueryClient;
function show(accounts?: Account[]) {
  if (accounts) api.list.mockResolvedValue(accounts);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  tree = () => <QueryClientProvider client={client}><AccountsScreen /></QueryClientProvider>;
  return render(tree());
}
const settle = (ms = 20) => act(async () => { await new Promise((done) => { setTimeout(done, ms); }); });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.press(button(name)); }); };
const row = (id: string) => screen.findByTestId(`account-${id}`);
const any = (text: string | RegExp) => screen.queryByText(text, { includeHiddenElements: true });
const modals = () => screen.UNSAFE_queryAllByType(Modal).filter((m) => m.props.visible);
/** The button at the right of the native header, which is not in this tree. */
const headerRight = () => (mockNavigation.setOptions.mock.calls.at(-1)?.[0] as { headerRight?: () => ReactElement }).headerRight;
const addAccount = () => {
  const { props } = headerRight()!() as ReactElement<{ onPress: () => void }>;
  return act(async () => props.onPress());
};
const pull = () => act(async () => (screen.getByTestId('accounts-scroll').props.refreshControl as ReactElement<{ onRefresh: () => void }>).props.onRefresh());

beforeAll(() => act(async () => primeReduceTransparency()));
beforeEach(async () => {
  jest.clearAllMocks();
  __resetAppAlertForTests();
  mockParams = undefined;
  mockFocused = true;
  mockNavigation.addListener.mockReturnValue(() => {});
  api.list.mockReset();
  api.remove.mockReset().mockResolvedValue({} as never);
  api.coverage.mockReset().mockReturnValue(never());
  summaryApi.mockReset().mockResolvedValue(aSummary({ netWorth: 6000, currentBalance: 6000, totalAssets: 6000 }));
  jest.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([]);
  plan('FREE');
  await safeStorage.removeItem(whichBankPromptKey('a3'));
});
const os = Platform.OS;
afterEach(() => { Platform.OS = os; client.clear(); jest.restoreAllMocks(); });

it('blocks screenshots', async () => {
  show([salary]);
  await row('a1');
  expect(usePreventScreenCapture).toHaveBeenCalled();
});

it('has its parts in order: title, plan, a note, a failed refresh, net worth, accounts, cards, Plus', async () => {
  Platform.OS = 'android';
  mockParams = { accountId: 'nobody', nonce: 1 };
  show([salary, card]);
  await screen.findByText('This account is no longer here.');
  await screen.findByText('Bring in the rest of your accounts');
  summaryApi.mockRejectedValue(new Error('down'));
  await pull();
  await screen.findByText("We couldn't refresh. Showing what was last loaded.");
  const parts = ['Accounts', '2 of 2 accounts on the Free plan', 'This account is no longer here.', "We couldn't refresh. Showing what was last loaded.",
    'Net worth', 'Bank accounts and wallets', 'Credit cards', 'Bring in the rest of your accounts'];
  const found = screen.root.findAll((n) => typeof n.type === 'string').flatMap((n) => {
    const own = [n.props.children].flat().join('');
    return parts.filter((part) => own === part);
  });
  expect([...new Set(found)]).toEqual(parts);
});

describe('loading', () => {
  it('shows the shape of the screen under its title, not a spinner, and nothing to add yet', () => {
    api.list.mockReturnValue(never());
    show();
    expectSkeletonNotSpinner();
    expect(screen.getByTestId('accounts-skeleton')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Accounts' })).toBeOnTheScreen();
    expect(headerRight()).toBeUndefined();
  });
  it('releases the shared pulse when the screen closes meanwhile', () => {
    api.list.mockReturnValue(never());
    show().unmount();
    expect(__activeShimmerCountForTests()).toBe(0);
  });
  it('never shows the first-time screen for a list that failed, and tries again', async () => {
    api.list.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your accounts.")).toBeOnTheScreen();
    expect(screen.queryByText('Add your first account from a statement')).toBeNull();
    expect(screen.queryByText('Net worth')).toBeNull();
    expect(headerRight()).toBeUndefined();
    let answer!: (a: Account[]) => void;
    api.list.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await press('Try again');
    expect(await screen.findByTestId('accounts-skeleton')).toBeTruthy();
    await act(async () => answer([salary]));
    expect(await row('a1')).toBeOnTheScreen();
  });
  it('keeps the list working when the net worth cannot be loaded', async () => {
    summaryApi.mockRejectedValueOnce(new Error('down'));
    show([salary]);
    expect(await screen.findByText("We couldn't load your net worth.")).toBeOnTheScreen();
    expect(await row('a1')).toBeOnTheScreen();
    await press('Try again');
    expect((await screen.findAllByText('₹6,000')).length).toBeGreaterThan(0);
  });
  it('says so when a refresh fails, keeps what it had, and tries again', async () => {
    show([salary]);
    await row('a1');
    const note = "We couldn't refresh. Showing what was last loaded.";
    expect(screen.queryByText(note)).toBeNull();
    api.list.mockRejectedValueOnce(new Error('down'));
    await pull();
    expect(await screen.findByText(note)).toBeOnTheScreen();
    expect(await row('a1')).toBeOnTheScreen();
    await press('Try again');
    await waitFor(() => expect(screen.queryByText(note)).not.toBeOnTheScreen());
  });
  it('reads the accounts, the net worth, the statements and the plan again on a pull', async () => {
    show([salary]);
    await row('a1');
    const all = [api.list, summaryApi, planApi, jest.mocked(statementImportsApi.listGroupedByAccount)];
    const before = all.map((f) => f.mock.calls.length);
    await pull();
    await waitFor(() => all.forEach((f, i) => expect(f.mock.calls.length).toBeGreaterThan(before[i])));
  });
});

describe('with no accounts', () => {
  it('says how to begin, with no net worth and no second way to add', async () => {
    show([]);
    expect(await screen.findByText('Add your first account from a statement')).toBeOnTheScreen();
    expect(screen.queryByText('Net worth')).toBeNull();
    expect(headerRight()).toBeUndefined();
    await press('Import a statement');
    expect(mockTrack).toHaveBeenCalledWith('import-statement', 'contextual');
    expect(mockTabs).toHaveBeenCalledWith('Import');
  });
  it('adds one by hand, straight to the form', async () => {
    show([]);
    await screen.findByText('Add your first account from a statement');
    await press('Add an account by hand');
    expect(screen.getByLabelText('Account name')).toBeOnTheScreen();
  });
  it('shows the net worth over it to someone who has only investments', async () => {
    summaryApi.mockResolvedValue(aSummary({ netWorth: 90000, totalAssets: 90000 }));
    show([shares]);
    await screen.findByText('Add your first account from a statement');
    expect(await screen.findByLabelText('Investments, ₹90,000')).toBeOnTheScreen();
    expect(screen.queryByText('Shares')).toBeNull();
  });
});

describe('adding', () => {
  it('starts from the header, in the sheet, with no buzz, and closes', async () => {
    show([salary]);
    await row('a1');
    await addAccount();
    expect(modals()).toHaveLength(1);
    expect(screen.getByRole('button', { name: /by hand/i })).toBeOnTheScreen();
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    expect(modals()).toHaveLength(0);
    expectHaptics({});
  });
  it('has a header button that is tall enough to press', async () => {
    show([salary]);
    await row('a1');
    const { props } = headerRight()!() as ReactElement<{ accessibilityRole: string; style: object }>;
    expect(props.accessibilityRole).toBe('button');
    expect(props.style).toMatchObject({ minHeight: 44, minWidth: 44 });
  });
  it('offers Plus in its place with both Free places used', async () => {
    Platform.OS = 'android';
    show([salary, card]);
    await screen.findByText('2 of 2 accounts on the Free plan');
    await addAccount();
    expect(await screen.findByText('Add a third account with Plus')).toBeOnTheScreen();
  });
  it.each<[string, string, Account[]]>([['one place left', 'FREE', [salary]], ['Plus', 'PLUS', [salary, card]], ['more than Free adds', 'FREE', [salary, card, joint]]])(
    'does not count places with %s', async (_, code, accounts) => {
      plan(code);
      show(accounts);
      await row('a1');
      await settle();
      expect(screen.queryByText(/accounts on the Free plan/)).toBeNull();
    });
  it('leads to the plans from the offer under the accounts', async () => {
    Platform.OS = 'android';
    show([salary, card]);
    await screen.findByText('Bring in the rest of your accounts');
    await press('See Plus');
    expect(mockTrack).toHaveBeenCalledWith('subscription', 'contextual');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Subscription');
  });
  it('does not open the new account over the screen the person went to meanwhile', async () => {
    show([salary]);
    await row('a1');
    await addAccount();
    await press(/by hand/i);
    fireEvent.press(screen.getByLabelText('Wallet'));
    fireEvent.changeText(screen.getByLabelText('Account name'), 'Purse');
    let answer!: (a: Account) => void;
    api.create.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await press('Add account');
    expect(api.create).toHaveBeenCalledTimes(1);
    mockFocused = false;
    const purse = anAccount('w1', 'Purse', { accountType: 'WALLET' });
    api.list.mockResolvedValue([salary, purse]);
    await act(async () => { blur(); });
    await act(async () => answer(purse));
    await settle(SHEET_CLOSE_MS + 50);
    expect(modals()).toHaveLength(0);
    expect(await row('w1')).toBeOnTheScreen();
  });
});

function watchFocus() {
  const find = jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'findNodeHandle').mockImplementation((view) => (view ? 7 : null) as never);
  return { find, focus: jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {}) };
}
const focusedOn = (find: jest.SpyInstance) => (find.mock.calls.at(-1)![0] as { props: { testID: string } } | null)?.props.testID;
const blur = () => mockNavigation.addListener.mock.calls.filter(([event]) => event === 'blur').at(-1)![1]();

describe('an account', () => {
  it('opens in one sheet, with no buzz, and a screen reader goes back to its row', async () => {
    const { find, focus } = watchFocus();
    show([salary]);
    fireEvent.press(await row('a1'));
    await settle();
    expect(modals()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Edit details' })).toBeOnTheScreen();
    expectHaptics({});
    focus.mockClear();
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    expect(modals()).toHaveLength(0);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focusedOn(find)).toBe('account-a1');
  });
  it('gives a screen reader no old row after something else was opened, or on another screen', async () => {
    show([salary, joint]);
    fireEvent.press(await row('a1'));
    await settle();
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    await addAccount();
    const { focus } = watchFocus();
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    expect(focus).not.toHaveBeenCalled();
    fireEvent.press(await row('a1'));
    await settle();
    focus.mockClear();
    mockParams = { accountId: 'a2', nonce: 5 };
    screen.rerender(tree());
    await settle();
    await press('Close');
    focus.mockClear();
    await settle(SHEET_CLOSE_MS + 50);
    expect(focus).not.toHaveBeenCalled();
    fireEvent.press(await row('a1'));
    await settle();
    focus.mockClear();
    mockFocused = false;
    await act(async () => { blur(); });
    await settle(SHEET_CLOSE_MS + 50);
    expect(focus).not.toHaveBeenCalled();
  });
  it('opens its details again, not the form it was left in', async () => {
    show([salary]);
    fireEvent.press(await row('a1'));
    await settle();
    await press('Edit details');
    expect(screen.getByLabelText('Account name')).toBeOnTheScreen();
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    fireEvent.press(await row('a1'));
    await settle();
    expect(screen.getByRole('button', { name: 'Edit details' })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Account name')).toBeNull();
  });
  it('opens from the net worth card', async () => {
    summaryApi.mockResolvedValue(aSummary({ accountsWithUnknownBalance: 1 }));
    show([salary, joint]);
    await screen.findByText(/^Incomplete/);
    await press(/^Incomplete/);
    expect(screen.getByRole('button', { name: 'Enter the balance' })).toBeOnTheScreen();
  });
  it('deleted here leaves the list, says so, and does not send a screen reader to a row that has gone', async () => {
    show([salary, joint]);
    fireEvent.press(await row('a1'));
    await settle();
    await press('Delete account');
    api.list.mockResolvedValue([joint]);
    const { focus } = watchFocus();
    await act(async () => { fireEvent.press(screen.getAllByRole('button', { name: 'Delete account' }).at(-1)!); });
    await settle(SHEET_CLOSE_MS + 50);
    expect(screen.getByText('Salary account was deleted from Fynora.')).toBeOnTheScreen();
    expect(screen.queryByTestId('account-a1')).toBeNull();
    expect(focus).not.toHaveBeenCalled();
  });
  it('closes and says so when it was deleted somewhere else', async () => {
    show([salary, joint]);
    fireEvent.press(await row('a1'));
    await settle();
    api.list.mockResolvedValue([joint]);
    await act(async () => { await client.invalidateQueries({ queryKey: ['accounts'] }); });
    await settle(SHEET_CLOSE_MS + 50);
    expect(screen.getByText('This account is no longer here.')).toBeOnTheScreen();
    expect(modals()).toHaveLength(0);
  });
  it('leads to the import from its sheet, which closes', async () => {
    show([salary]);
    fireEvent.press(await row('a1'));
    await settle();
    await press('Import a statement');
    expect(mockTabs).toHaveBeenCalledWith('Import');
    await settle(SHEET_CLOSE_MS + 50);
    expect(modals()).toHaveLength(0);
  });
});

describe('"Which bank is this?"', () => {
  it('opens only the bank, and is not asked again once answered, "Other bank" included', async () => {
    show([imported]);
    await screen.findByTestId('which-bank-a3');
    await press('Choose bank for Bank statement');
    expect(screen.queryByLabelText('Account name')).toBeNull();
    fireEvent.press(await screen.findByTestId(/-option-OTHER$/));
    await press(/^Save/);
    await settle();
    expect(any('Which bank is this?')).toBeNull();
    screen.unmount();
    show([imported]);
    await row('a3');
    await settle();
    expect(screen.queryByTestId('which-bank-a3')).toBeNull();
  });
  it('is not asked again once dismissed', async () => {
    show([imported]);
    await screen.findByTestId('which-bank-a3');
    await press("Don't ask again about Bank statement");
    expect(screen.queryByTestId('which-bank-a3')).toBeNull();
  });
  it('gives a screen reader its row back after the form', async () => {
    const { find, focus } = watchFocus();
    show([imported]);
    await screen.findByTestId('which-bank-a3');
    await press('Choose bank for Bank statement');
    focus.mockClear();
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focusedOn(find)).toBe('account-a3');
  });
});

describe('from somewhere else', () => {
  it('opens the account it was asked for', async () => {
    mockParams = { accountId: 'a2', nonce: 1 };
    show([salary, joint]);
    expect(await screen.findByRole('button', { name: 'Enter the balance' })).toBeOnTheScreen();
  });
  it('opens it once, and again when asked again, over a form and from the top', async () => {
    mockParams = { accountId: 'a2', nonce: 1 };
    show([salary, joint]);
    await screen.findByRole('button', { name: 'Enter the balance' });
    await press('Close');
    await settle(SHEET_CLOSE_MS + 50);
    screen.rerender(tree());
    await settle();
    expect(modals()).toHaveLength(0);
    await addAccount();
    expect(screen.queryByRole('button', { name: 'Enter the balance' })).toBeNull();
    const toTop = (screen.UNSAFE_getAllByType(ScrollView).find((v) => v.props.testID === 'accounts-scroll')!.instance as unknown as { scrollTo: jest.Mock }).scrollTo;
    toTop.mockClear();
    mockParams = { accountId: 'a2', nonce: 2 };
    screen.rerender(tree());
    await settle();
    expect(screen.getByRole('button', { name: 'Enter the balance' })).toBeOnTheScreen();
    expect(modals()).toHaveLength(1);
    expect(toTop).toHaveBeenCalledTimes(1);
  });
  it('says so when it does not have that account', async () => {
    mockParams = { accountId: 'nobody', nonce: 1 };
    show([salary]);
    expect(await screen.findByText('This account is no longer here.')).toBeOnTheScreen();
    expect(modals()).toHaveLength(0);
  });
  it('opens nothing when it was asked for none', async () => {
    show([salary]);
    await row('a1');
    await settle();
    expect(modals()).toHaveLength(0);
    expect(any('This account is no longer here.')).toBeNull();
  });
});

it('closes its sheet when the app goes to another screen, which it would cover, an unfinished form too', async () => {
  show([salary]);
  fireEvent.press(await row('a1'));
  await settle();
  await act(async () => { blur(); });
  await settle(SHEET_CLOSE_MS + 50);
  expect(modals()).toHaveLength(0);
  await addAccount();
  expect(modals()).toHaveLength(1);
  await act(async () => { blur(); });
  await settle(SHEET_CLOSE_MS + 50);
  expect(modals()).toHaveLength(0);
});

describe('an answer that comes after the person left the form for another screen', () => {
  /** Leaves as a tapped notification does: the sheet closes with the request still on its way. */
  const goAway = async () => {
    mockFocused = false;
    await act(async () => { blur(); });
    await settle(SHEET_CLOSE_MS + 50);
  };
  const waiting = <T,>() => {
    let done!: (value: T) => void; let fail!: (e: unknown) => void;
    const promise = new Promise<T>((yes, no) => { done = yes; fail = no; });
    return { promise, done, fail };
  };
  const purse = anAccount('w1', 'Purse', { accountType: 'WALLET' });
  async function addPurse() {
    await addAccount();
    await press(/by hand/i);
    fireEvent.press(screen.getByLabelText('Wallet'));
    fireEvent.changeText(screen.getByLabelText('Account name'), 'Purse');
    const answer = waiting<Account>();
    api.create.mockReturnValueOnce(answer.promise);
    await press('Add account');
    return answer;
  }
  async function editSalary() {
    fireEvent.press(await row('a1'));
    await settle();
    await press('Edit details');
    fireEvent.changeText(screen.getByLabelText('Account name'), 'Half typed');
  }

  it('does not take the place of another form', async () => {
    show([salary]);
    await row('a1');
    const answer = await addPurse();
    await goAway();
    mockFocused = true;
    await editSalary();
    api.list.mockResolvedValue([salary, purse]);
    await act(async () => answer.done(purse));
    await settle();
    expect(screen.getByLabelText('Account name').props.value).toBe('Half typed');
    expect(screen.queryByTestId('account-w1', { includeHiddenElements: true })).not.toBeNull();
  });
  it('does not close a later form of the same account', async () => {
    show([salary]);
    await editSalary();
    const answer = waiting<Account>();
    api.update.mockReturnValueOnce(answer.promise);
    await press('Save');
    await goAway();
    mockFocused = true;
    await editSalary();
    await act(async () => answer.done({ ...salary, name: 'First' }));
    await settle();
    expect(screen.getByLabelText('Account name').props.value).toBe('Half typed');
  });
  it('does not open the Plus offer over that screen', async () => {
    show([salary]);
    await row('a1');
    const answer = await addPurse();
    await goAway();
    await act(async () => answer.fail({ response: { status: 403, data: { errorCode: 'ENTITLEMENT_002' } } }));
    await settle(SHEET_CLOSE_MS + 50);
    expect(modals()).toHaveLength(0);
  });
  it('reads the accounts again when none came, before leaving or after', async () => {
    plan('PLUS');
    show([salary]);
    await row('a1');
    const before = await addPurse();
    await act(async () => before.fail(new Error('Network Error')));
    let reads = api.list.mock.calls.length;
    api.list.mockResolvedValue([salary, purse]);
    await goAway();
    expect(api.list.mock.calls.length).toBeGreaterThan(reads);
    expect(await row('w1')).toBeOnTheScreen();

    mockFocused = true;
    const after = await addPurse();
    await goAway();
    reads = api.list.mock.calls.length;
    await act(async () => after.fail(new Error('Network Error')));
    await settle();
    expect(api.list.mock.calls.length).toBeGreaterThan(reads);
  });
});

it('scrolls up to why the open account has gone, which is over the list', async () => {
  show([salary, joint]);
  fireEvent.press(await row('a2'));
  await settle();
  const toTop = (screen.UNSAFE_getAllByType(ScrollView).find((v) => v.props.testID === 'accounts-scroll')!.instance as unknown as { scrollTo: jest.Mock }).scrollTo;
  toTop.mockClear();
  api.list.mockResolvedValue([salary]);
  await act(async () => { await client.invalidateQueries({ queryKey: ['accounts'] }); });
  await settle(SHEET_CLOSE_MS + 50);
  expect(screen.getByText('This account is no longer here.')).toBeOnTheScreen();
  expect(toTop).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
});
