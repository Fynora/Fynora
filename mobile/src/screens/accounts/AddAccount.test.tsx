import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, Modal, Platform, StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { act, fireEvent, render, screen as view, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { accountsApi, banksApi, billingApi, entitlementsApi } from '../../api/endpoints';
import { AppCoveredProvider } from '../../components/AppModal';
import { __resetAppAlertForTests } from '../../lib/appAlert';
import { PLUS_ADDS } from '../../lib/billingStatus';
import { reportTransportFailure } from '../../lib/monitoring';
import { playIntroOffer } from '../../lib/revenueCat';
import { trackNavigation } from '../../lib/trackNavigation';
import { aBank, aCard, anAccount, TODAY } from '../../test/accountData';
import type { Account } from '../../types';
import { AccountSheet, type Face } from './AccountSheet';
import { PlusOffer } from './PlusOffer';
import { useAccountsScreen, type AccountsScreenState } from './useAccountsScreen';

jest.mock('../../api/endpoints', () => ({
  accountsApi: { list: jest.fn(), create: jest.fn(), update: jest.fn(), coverage: jest.fn(() => new Promise(() => {})) },
  banksApi: { list: jest.fn() }, billingApi: { offers: jest.fn() }, entitlementsApi: { mine: jest.fn() },
  dashboardApi: { summary: jest.fn().mockResolvedValue({}) }, statementImportsApi: { listGroupedByAccount: jest.fn().mockResolvedValue([]) },
}));
const mockShows: boolean[] = [];
jest.mock('../../components/AppModal', () => {
  const actual = jest.requireActual('../../components/AppModal');
  return { ...actual, AppModal: (props: { visible: boolean }) => { mockShows.push(props.visible); return <actual.AppModal {...props} />; } };
});
const mockIosPurchases = { enabled: false };
jest.mock('../../lib/iosPurchases', () => ({ get IOS_PURCHASES_ENABLED() { return mockIosPurchases.enabled; } }));
jest.mock('../../lib/revenueCat', () => ({ playIntroOffer: jest.fn() }));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../../lib/monitoring', () => ({ ...jest.requireActual('../../lib/monitoring'), reportTransportFailure: jest.fn() }));
const mockTabs = jest.fn(), mockMore = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ getParent: () => ({ navigate: mockTabs }), navigate: mockMore }) }));

const create = jest.mocked(accountsApi.create);
const list = jest.mocked(accountsApi.list);
const mine = jest.mocked(entitlementsApi.mine);
const offers = jest.mocked(billingApi.offers);
const playOffer = jest.mocked(playIntroOffer);

const plan = (planCode: string) => ({ planCode, planName: null, features: {} }) as never;
const some = (n: number) => Array.from({ length: n }, (_, i) => anAccount(`a${i}`, `Account ${i}`));
const made = anAccount('new', 'Pay', { balance: 1234 });

let onScreen: AccountsScreenState;
let start: (face: Face) => void;
let cover: (on: boolean) => void;
/** The screen's own part, on the real data. */
function Screen() {
  const [face, setFace] = useState<Face>('details');
  const [covered, setCovered] = useState(false);
  const data = useAccountsScreen();
  onScreen = data;
  start = setFace;
  cover = setCovered;
  return (
    <AppCoveredProvider value={covered}>
      <PlusOffer screen={data} onPlans={jest.fn()} />
      <AccountSheet
        screen={data} face={face} onFace={setFace} asks={() => false} onAnswered={jest.fn()} today={TODAY} onClosed={jest.fn()}
      />
    </AppCoveredProvider>
  );
}
const settle = (ms = 20) => act(async () => { await new Promise((done) => { setTimeout(done, ms); }); });
let client: QueryClient;
async function show(accounts: Account[] = [], face: Face = 'hand', planCode = 'PLUS') {
  list.mockResolvedValue(accounts);
  mine.mockResolvedValue(plan(planCode));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<Screen />, { wrapper });
  await waitFor(() => expect(onScreen).toMatchObject({ status: 'ready', plan: planCode === 'FREE' ? 'free' : 'plus' }));
  list.mockClear(); mine.mockClear();
  act(() => start(face));
  await settle();
}
const field = (label: string) => view.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);
const button = (name: string | RegExp) => view.getByRole('button', { name });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.press(button(name)); }); };
const kind = async (name: string) => { await act(async () => { fireEvent.press(view.getByRole('radio', { name })); }); };
const overdrawn = () => field('This account is overdrawn');
const add = async () => { await press('Add account'); await settle(); };
const heading = (name: string) => view.queryByRole('header', { name });
const isOpen = () => view.UNSAFE_getByType(Modal).props.visible;
const bodies = () => create.mock.calls.map(([body]) => body);
const focused = () => {
  const { focus } = view.UNSAFE_root.findAll((n) => typeof n.instance?.focus === 'function' && n.props.accessibilityLabel)[0].instance;
  return jest.mocked(focus).mock.contexts.map((input: { props: { accessibilityLabel: string } }) => input.props.accessibilityLabel);
};
async function chooseBank(name = 'Sample Bank') { await press(/^(Choose|Change) bank$/); await press(name); }
async function fill() { type('Account name', 'Pay'); await chooseBank(); }
const refusal = (errorCode: string, message = 'x', status = 409) => ({ response: { status, data: { errorCode, message } } });
const lost = new Error('offline');

const os = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks();
  __resetAppAlertForTests();
  Platform.OS = 'android';
  mockIosPurchases.enabled = false;
  create.mockReset().mockResolvedValue(made);
  playOffer.mockReset().mockResolvedValue(null);
  offers.mockReset().mockResolvedValue([]);
  jest.mocked(banksApi.list).mockResolvedValue([aBank('SAMPLE', 'Sample Bank'), aBank('SECOND', 'Second Bank')]);
});
afterEach(() => { Platform.OS = os; client.clear(); jest.restoreAllMocks(); });

describe('the choice', () => {
  it('offers a statement first, which opens Import and closes the sheet', async () => {
    await show([], 'add');
    expect(heading('Add an account')).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
    await press('Import a statement. Fynora fills in the bank, number and balance');
    expect(isOpen()).toBe(false);
    expect(mockTabs).toHaveBeenCalledWith('Import');
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
  });
  it('then by hand, in the same sheet, and back', async () => {
    await show([], 'add');
    await press('Add it by hand. For a wallet, or before your first statement');
    expect(heading('Add an account by hand')).toBeOnTheScreen();
    expect(isOpen()).toBe(true);
    await press('Back');
    expect(heading('Add an account')).toBeOnTheScreen();
    await press('Close');
    expect(isOpen()).toBe(false);
  });
  it('has no way back from the form when it was opened by itself', async () => {
    await show([], 'hand');
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
    act(() => { view.UNSAFE_getByType(Modal).props.onRequestClose({}); });
    expect(isOpen()).toBe(false);
  });
});

describe('by hand', () => {
  it('draws the bank and its list like the boxes around them', async () => {
    await show();
    const own = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style);
    fireEvent.press(view.getByTestId('add-bank-change'));
    const option = await view.findByTestId('add-bank-option-SAMPLE');
    expect(own(view.getByText('Bank'))).toEqual(own(view.getByText('Account name')));
    const box = { paddingHorizontal: 12, minHeight: 48 };
    expect(own(view.getByTestId('add-bank-value').parent!.parent!)).toMatchObject(box);
    expect(own(view.getByTestId('add-bank-search'))).toMatchObject(box);
    expect(own(option)).toMatchObject(box);
    // As much room under it as under a box that can show what is wrong.
    expect(own(view.getByTestId('add-bank-value').parent!.parent!.parent!.parent!)).toMatchObject({ marginBottom: 22 });
  });

  it('offers the three types and never an investment, with no bank chosen beforehand', async () => {
    await show();
    expect(view.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(['Bank account', 'Card', 'Wallet']);
    expect(view.getByRole('radio', { name: 'Bank account' })).toBeChecked();
    expect(view.getByTestId('add-bank-value')).toHaveTextContent('Not chosen yet');
    // The list of banks would push the rest of the form off the screen.
    expect(view.queryByLabelText('Search banks')).toBeNull();
  });

  it('keeps the overdrawn switch level with its words', async () => {
    await show();
    expect(overdrawn()).toHaveStyle({ alignSelf: 'center' });
  });

  it('ticks only when the type changes', async () => {
    await show();
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Bank account' })); });
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Wallet' })); });
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  it('asks for a name, then for the bank, beside the button as well', async () => {
    await show();
    await add();
    expect(view.getByText('Enter a name.')).toBeOnTheScreen();
    expect(focused()).toEqual(['Account name']);
    expect(view.queryByLabelText('IFSC')).toBeNull();
    expect(view.getAllByText('Choose the bank, or "Other bank".')).toHaveLength(1);
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    type('Account name', 'Pay');
    await add();
    expect(view.getAllByText('Choose the bank, or "Other bank".')).toHaveLength(2);
    expect(say).toHaveBeenCalledWith('Choose the bank, or "Other bank".');
    await chooseBank();
    expect(view.queryByText('Choose the bank, or "Other bank".')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('sends no balance when it is left empty, and says what that means', async () => {
    await show();
    expect(view.getByText('If you leave it empty, it shows as not known, never as ₹0.')).toBeOnTheScreen();
    await fill();
    await add();
    expect(bodies()).toEqual([{ name: 'Pay', accountType: 'SAVINGS', bankId: 'SAMPLE', idempotencyKey: expect.any(String) }]);
  });

  it.each([['0', false, 0], ['500', true, -500], ['0', true, 0], ['1,00,396.53', false, 100396.53]])('sends a balance of %s (overdrawn: %s) as one that was typed', async (text, below, balance) => {
    await show();
    await fill();
    type('Balance today', text);
    if (below) fireEvent(overdrawn(), 'valueChange', true);
    await add();
    expect(bodies()[0]).toMatchObject({ balance, balanceTyped: true });
    expect(Object.is(bodies()[0].balance, -0)).toBe(false);
  });

  it.each([
    ['Bank account', 'Balance today', 'Enter the amount in rupees, like 12345.67, or leave it empty. If the account is overdrawn, turn on the switch below.'],
    ['Card', 'Amount you owe today', 'Enter the amount in rupees, like 12345.67, or leave it empty.'],
    ['Wallet', 'Balance today', 'Enter the amount in rupees, like 12345.67, or leave it empty.'],
  ])('does not send an amount it cannot read (%s)', async (name, label, words) => {
    await show();
    await fill();
    await kind(name);
    for (const text of ['12,50', '-500', 'abc']) {
      type(label, text);
      await add();
      expect(view.getByText(words)).toBeOnTheScreen();
      expect(field(label).props.accessibilityHint).toBe(words);
    }
    expect(focused()).toEqual([label, label, label]);
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps what was typed when the type changes, and sends only what the type has', async () => {
    jest.mocked(DateTimePickerAndroid.open).mockImplementation(({ onChange }) => { onChange?.({ type: 'set' } as never, new Date(2027, 0, 4)); });
    await show();
    await fill();
    type('Balance today', '100');
    fireEvent(overdrawn(), 'valueChange', true);
    type('Last 4 digits', '1000 4821');
    await press('More details');
    type('IFSC', 'abcd0xxxxxx'); type('Branch', 'Sample Road'); type('Account holder', ' Sample Person ');
    await kind('Card');
    expect(field('Account name').props.value).toBe('Pay');
    expect(field('Amount you owe today').props.value).toBe('100');
    for (const gone of ['IFSC', 'Branch']) expect(view.queryByLabelText(gone)).toBeNull();
    expect(view.queryByLabelText('This account is overdrawn')).toBeNull();
    type('Credit limit', '1,50,000');
    // As far from the next box as the other boxes are.
    expect(view.getByTestId('pay-by')).toHaveStyle({ marginBottom: 18 });
    await press(/^Pay by: /);
    await add();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(bodies()[0]).toEqual({
      name: 'Pay', accountType: 'CREDIT_CARD', bankId: 'SAMPLE', balance: 100, balanceTyped: true, accountNumberMasked: '••••4821',
      accountHolderName: 'Sample Person', creditLimit: 150000, dueDate: '2027-01-04', idempotencyKey: expect.any(String),
    });
  });

  it('sends the details of a bank account, and none of a card', async () => {
    await show();
    await fill();
    await kind('Card');
    await press('More details');
    type('Credit limit', '5');
    await kind('Bank account');
    expect(view.queryByLabelText('Credit limit')).toBeNull();
    type('IFSC', ' abcd0xxxxxx '); type('Branch', ' Sample Road ');
    await add();
    expect(bodies()[0]).toEqual({
      name: 'Pay', accountType: 'SAVINGS', bankId: 'SAMPLE', ifscCode: 'ABCD0XXXXXX', branchName: 'Sample Road', idempotencyKey: expect.any(String),
    });
  });

  it('a problem in what another type has does not stop this one', async () => {
    await show();
    await fill();
    await press('More details');
    type('IFSC', 'ABC');
    await kind('Card');
    type('Credit limit', '12,50');
    await kind('Wallet');
    expect(view.queryByLabelText('This account is overdrawn')).toBeNull();
    await add();
    expect(bodies()[0]).toEqual({ name: 'Pay', accountType: 'WALLET', bankId: 'SAMPLE', idempotencyKey: expect.any(String) });
    create.mockClear();
    act(() => start('hand'));
    await settle();
    await fill();
    await kind('Card');
    await press('More details');
    type('Credit limit', '0');
    await add();
    expect(bodies()[0]).toEqual({ name: 'Pay', accountType: 'CREDIT_CARD', bankId: 'SAMPLE', idempotencyKey: expect.any(String) });
  });

  it('needs no bank for a wallet', async () => {
    await show();
    await kind('Wallet');
    expect(view.getByText('Company, if you want its logo')).toBeOnTheScreen();
    type('Account name', 'Purse');
    await add();
    expect(bodies()[0]).toEqual({ name: 'Purse', accountType: 'WALLET', idempotencyKey: expect.any(String) });
  });

  it.each([
    ['Bank account', 'IFSC', 'ABC', 'An IFSC has 4 letters, a zero, then 6 letters or numbers.'],
    ['Card', 'Credit limit', '12,50', 'Enter the limit in rupees, like 150000.'],
  ])('opens "More details" to show a mistake in there (%s)', async (name, label, text, words) => {
    await show();
    await fill();
    await kind(name);
    await press('More details');
    expect(button('More details').props.accessibilityState).toMatchObject({ expanded: true });
    type(label, text);
    await press('More details');
    expect(view.queryByLabelText(label)).toBeNull();
    await add();
    expect(view.getByText(words)).toBeOnTheScreen();
    expect(focused()).toEqual([label]);
    expect(create).not.toHaveBeenCalled();
  });

  it('wants all four digits, or none', async () => {
    await show();
    await fill();
    type('Last 4 digits', '12');
    await add();
    expect(view.getByText('Enter all 4 digits, or leave it empty.')).toBeOnTheScreen();
    expect(create).not.toHaveBeenCalled();
  });

  it('forgets an old problem when something changes, and when the type does', async () => {
    await show();
    await add();
    type('Account name', 'P');
    expect(view.queryByText('Enter a name.')).toBeNull();
    type('Account name', '');
    await add();
    await kind('Card');
    expect(view.queryByText('Enter a name.')).toBeNull();
  });

  it('keeps what was typed while the app is locked', async () => {
    await show();
    await fill();
    await press('More details');
    act(() => cover(true));
    act(() => cover(false));
    expect(field('Account name').props.value).toBe('Pay');
    expect(view.getByTestId('add-bank-value')).toHaveTextContent('Sample Bank');
    expect(field('IFSC')).toBeOnTheScreen();
  });
});

describe('an account that looks the same', () => {
  const there = anAccount('a1', 'Old salary', { accountNumberMasked: 'XX4821' });
  const question = () => view.queryByText('You already have Old salary, Sample Bank ••4821. Is this another account?');
  it('is asked about first, and can still be added', async () => {
    await show([there]);
    await fill();
    type('Last 4 digits', '4821');
    await add();
    await add();
    expect(question()).toBeOnTheScreen();
    expect(create).not.toHaveBeenCalled();
    await press('Add a second one');
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('is asked about again after a change, and only for the same bank, type and digits', async () => {
    await show([there, aCard('c1', 'Travel', { accountNumberMasked: 'XX9034' })]);
    await fill();
    type('Last 4 digits', '4821');
    await add();
    await chooseBank('Second Bank');
    expect(question()).toBeNull();
    await chooseBank();
    await kind('Card');
    await kind('Bank account');
    await add();
    expect(question()).toBeOnTheScreen();
    type('Last 4 digits', '9034');
    await add();
    expect(create).toHaveBeenCalledTimes(1);
  });
  it.each([['Second Bank', 'Bank account'], ['Sample Bank', 'Card']])('is not asked about for %s, %s', async (bank, name) => {
    await show([there]);
    type('Account name', 'Pay');
    await chooseBank(bank);
    await kind(name);
    type('Last 4 digits', '4821');
    await add();
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('counts "Other bank" and no bank as the same', async () => {
    await show([anAccount('w1', 'Purse', { accountType: 'WALLET', bank: aBank('OTHER', null), accountNumberMasked: 'XX4821' })]);
    await kind('Wallet');
    type('Account name', 'Second purse');
    type('Last 4 digits', '4821');
    await add();
    expect(button('Add a second one')).toBeOnTheScreen();
  });
});

describe('sending it', () => {
  it('opens the new account in the same sheet, which never closes in between', async () => {
    await show([anAccount('a1', 'Salary')]);
    await fill();
    mockShows.length = 0;
    list.mockResolvedValue([anAccount('a1', 'Salary'), made]);
    await add();
    expect(mockShows).not.toContain(false);
    expect(isOpen()).toBe(true);
    expect(heading('Pay')).toBeOnTheScreen();
    expect(view.getByText('₹1,234.00')).toBeOnTheScreen();
    expect(onScreen.accounts.map((a) => a.id)).toEqual(['a1', 'new']);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
    // And closing it closes it: the form does not come back.
    await press('Close');
    expect(isOpen()).toBe(false);
  });

  it('opens the second account of someone on Free, not the offer', async () => {
    await show([anAccount('a1', 'Salary')], 'add', 'FREE');
    await press(/^Add it by hand/);
    await fill();
    list.mockResolvedValue([anAccount('a1', 'Salary'), made]);
    await add();
    expect(onScreen.full).toBe(true);
    expect(heading('Pay')).toBeOnTheScreen();
  });

  it('keeps the form when the second place is taken somewhere else while it is filled in', async () => {
    await show([anAccount('a1', 'Salary')], 'hand', 'FREE');
    await fill();
    list.mockResolvedValue(some(2));
    act(() => onScreen.refreshAll());
    await waitFor(() => expect(onScreen.full).toBe(true));
    expect(field('Account name').props.value).toBe('Pay');
  });

  it('sends one request for two quick presses, and the same key on every try, until it is opened again', async () => {
    create.mockRejectedValueOnce(lost);
    await show();
    await fill();
    await act(async () => { const b = button('Add account'); fireEvent.press(b); fireEvent.press(b); });
    expect(create).toHaveBeenCalledTimes(1);
    expect(view.getByText("We couldn't add this account. Please try again.")).toBeOnTheScreen();
    expect(reportTransportFailure).toHaveBeenCalledWith(lost, 'accounts:add', expect.any(Number));
    type('Balance today', '5');
    list.mockResolvedValue([made]);
    await add();
    const [first, second] = bodies().map((b) => b.idempotencyKey);
    expect(second).toBe(first);
    await press('Close');
    act(() => start('hand'));
    await settle();
    expect(field('Account name').props.value).toBe('');
    await fill();
    await add();
    expect(bodies()[2].idempotencyKey).not.toBe(first);
  });

  it('cannot be left or typed in while it sends', async () => {
    let answer: (a: Account) => void = () => {};
    create.mockReturnValueOnce(new Promise((yes) => { answer = yes; }));
    await show();
    await fill();
    await press('Add account');
    expect(button('Adding…')).toBeDisabled();
    expect(button('Close')).toBeDisabled();
    fireEvent.press(view.getByTestId('sheet-backdrop', { includeHiddenElements: true }));
    expect(isOpen()).toBe(true);
    type('Account name', 'x');
    expect(field('Account name').props.value).toBe('Pay');
    expect(view.getByTestId('form-fields').props.pointerEvents).toBe('none');
    await act(async () => { answer(made); });
  });

  it('says so when an earlier try had gone through, reads the accounts again, and closes without a question', async () => {
    create.mockRejectedValue(refusal('ACC_005'));
    await show();
    await fill();
    list.mockResolvedValue([made]);
    await add();
    expect(view.getByText('Your first try did add this account, with the details you had then. Close this window to see it. You can edit it there.')).toBeOnTheScreen();
    expect(onScreen.accounts.map((a) => a.id)).toEqual(['new']);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('error');
    type('Account name', 'Pays');
    await press('Close');
    expect(isOpen()).toBe(false);
  });

  it('says what the server said, and keeps the form', async () => {
    create.mockRejectedValue(refusal('VAL_001', 'The name is too long.', 400));
    await show();
    await fill();
    await add();
    expect(view.getByText('The name is too long.')).toBeOnTheScreen();
    expect(field('Account name').props.value).toBe('Pay');
    type('Account name', 'P');
    expect(view.queryByText('The name is too long.')).toBeNull();
  });

  it.each([
    ['a name', () => type('Account name', 'P')], ['the switch', () => fireEvent(overdrawn(), 'valueChange', true)],
  ])('asks before leaving after %s alone', async (_, change) => {
    await show();
    change();
    await press('Close');
    expect(view.getByText('Leave without saving?')).toBeOnTheScreen();
  });

  it('asks before leaving once something is typed or chosen, and reads the accounts again after a try with no answer', async () => {
    create.mockRejectedValue(lost);
    await show([], 'add');
    await press(/^Add it by hand/);
    await kind('Card');
    await press('Back');
    expect(view.queryByText('Leave without saving?')).toBeNull();
    await press(/^Add it by hand/);
    await chooseBank();
    await press('Back');
    expect(view.getByText('Leave without saving?')).toBeOnTheScreen();
    await press('Keep editing');
    type('Account name', 'Pay');
    await add();
    list.mockClear();
    await press('Close');
    await press('Leave');
    await settle();
    expect(isOpen()).toBe(false);
    expect(list).toHaveBeenCalled();
  });
});

describe('Free, with both places used', () => {
  const free = (n = 2, face: Face = 'add') => show(some(n), face, 'FREE');

  it.each(['add', 'hand'] as const)('offers Plus in place of adding, and reads the plan again (%s)', async (face) => {
    await free(2, face);
    expect(heading('Add a third account with Plus')).toBeOnTheScreen();
    expect(view.getByText("Free holds two bank accounts, cards or wallets. You have two. Investments don't count.")).toBeOnTheScreen();
    expect(view.getByText('On Free you can still import statements into the two you have.')).toBeOnTheScreen();
    expect(mine).toHaveBeenCalledTimes(1);
    expect(view.queryByRole('radio')).toBeNull();
  });

  it('turns into the choice when Plus was bought meanwhile, and stays that way', async () => {
    let answer: (p: never) => void = () => {};
    await show(some(2), 'details', 'FREE');
    mine.mockReturnValueOnce(new Promise((yes) => { answer = yes; }));
    act(() => start('add'));
    await settle();
    expect(heading('Add a third account with Plus')).toBeOnTheScreen();
    await act(async () => { answer(plan('PLUS')); });
    await settle();
    expect(heading('Add an account')).toBeOnTheScreen();
    expect(isOpen()).toBe(true);
  });

  it('has its own words for more than two', async () => {
    await free(5);
    expect(heading('Add another account with Plus')).toBeOnTheScreen();
    expect(view.getByText("5 accounts. Free adds up to 2. Investments don't count.")).toBeOnTheScreen();
    expect(view.getByText('On Free you can still import statements into the ones you have.')).toBeOnTheScreen();
  });

  it('shows the price by the month only, and leads to the plans', async () => {
    await free();
    expect(view.getAllByText('₹249 a month. GST included.')).toHaveLength(2);
    expect(view.queryByText(/year\. GST|1,999/)).toBeNull();
    await act(async () => { fireEvent.press(view.getAllByRole('button', { name: 'See Plus' }).at(-1)!); });
    expect(isOpen()).toBe(false);
    expect(mockMore).toHaveBeenCalledWith('Subscription');
    expect(trackNavigation).toHaveBeenCalledWith('subscription', 'contextual');
  });

  it('closes on "Not now"', async () => {
    await free();
    await press('Not now');
    expect(isOpen()).toBe(false);
  });

  it("opens when the server says the plan's places are used, though the phone thought otherwise", async () => {
    create.mockRejectedValue(refusal('ENTITLEMENT_002'));
    await show([anAccount('a1', 'Salary')], 'hand', 'FREE');
    await fill();
    list.mockResolvedValue(some(2));
    await add();
    expect(heading('Add a third account with Plus')).toBeOnTheScreen();
    expect(mine).toHaveBeenCalled();
    expect(onScreen.accounts).toHaveLength(2);
    expect(Haptics.notificationAsync).not.toHaveBeenCalledWith('success');
    await press('Close');
    expect(isOpen()).toBe(false);
  });

  it('says only how many Free holds on an iPhone that sells nothing', async () => {
    Platform.OS = 'ios';
    await free();
    expect(heading('Free holds two accounts')).toBeOnTheScreen();
    expect(view.getByText("Free holds two bank accounts, cards or wallets. You have two. Investments don't count.")).toBeOnTheScreen();
    expect(view.getByText('On Free you can still import statements into the two you have.')).toBeOnTheScreen();
    expect(view.queryByText(/₹|Plus/)).toBeNull();
    expect(view.queryByRole('button', { name: /Plus/ })).toBeNull();
    expect(playOffer).not.toHaveBeenCalled();
  });

  it('sells on an iPhone once purchases are on', async () => {
    Platform.OS = 'ios';
    mockIosPurchases.enabled = true;
    await free();
    expect(heading('Add a third account with Plus')).toBeOnTheScreen();
    expect(view.getAllByRole('button', { name: 'See Plus' }).length).toBeGreaterThan(0);
  });
});

describe('the offer under the accounts', () => {
  const onPlans = jest.fn();
  async function offer(count: number, over: Partial<AccountsScreenState> = {}) {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    render(<QueryClientProvider client={client}><PlusOffer screen={{ full: true, accounts: some(count), ...over }} onPlans={onPlans} /></QueryClientProvider>);
    await settle();
  }
  const title = () => heading('Bring in the rest of your accounts');

  it('says both places are in use, what Plus adds and what it costs', async () => {
    await offer(2);
    expect(title()).toBeOnTheScreen();
    expect(view.getByText('Both of your Free places are in use. Plus has no limit, so your net worth can count everything.')).toBeOnTheScreen();
    for (const [name, text] of [
      ['As many accounts as you have', 'Free stops at two.'],
      ['Statements longer than a month', 'Bring in a whole year from one file.'],
      ['Advanced reports', 'Trends, top merchants, one year against another.'],
    ]) expect(view.getByLabelText(`${name}. ${text}`)).toBeOnTheScreen();
    expect(view.getByText('₹249 a month. GST included.')).toBeOnTheScreen();
    await press('See Plus');
    expect(onPlans).toHaveBeenCalledTimes(1);
  });
  it('claims only what the plan lists', () => {
    client = new QueryClient();
    expect(PLUS_ADDS).toEqual(expect.arrayContaining([
      { label: 'Accounts', free: '2', plus: 'No limit' }, { label: 'Statement length', free: 'Up to one month', plus: 'More than one month' },
      { label: 'Advanced reports', free: 'No', plus: 'Yes' },
    ]));
  });
  it('says something else to someone who has more than Free adds, with no more logos than fit', async () => {
    await offer(5);
    expect(view.getByText('5 accounts. Free adds up to 2. Plus has no limit, so your net worth can count everything.')).toBeOnTheScreen();
    expect(view.getByTestId('places', { includeHiddenElements: true }).children).toHaveLength(7);
  });
  it('shows the first month Google Play would charge, and what comes after', async () => {
    playOffer.mockResolvedValue({ offerPrice: '₹125', regularPrice: '₹249' });
    offers.mockResolvedValue([{
      planCode: 'PLUS', billingCycle: 'MONTHLY', code: 'SAMPLE', label: 'Sample offer', firstPeriodPrice: 125, regularPrice: 249, endsAt: '2099-01-07T18:30:00Z',
    }]);
    await offer(2);
    expect(view.getByText('Sample offer · ends 7 Jan')).toBeOnTheScreen();
    expect(view.getByText('₹125 for your first month. Then ₹249 a month. GST included.')).toBeOnTheScreen();
  });
  it('is not there with a place left, for Plus, or while the plan is not known', async () => {
    await offer(1, { full: false });
    expect(title()).toBeNull();
    expect(playOffer).not.toHaveBeenCalled();
  });
  it('is not there on an iPhone that sells nothing', async () => {
    Platform.OS = 'ios';
    await offer(2);
    expect(title()).toBeNull();
    expect(playOffer).not.toHaveBeenCalled();
  });
});
