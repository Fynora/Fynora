import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, Modal, Platform, StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { act, fireEvent, render, screen as view, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { accountsApi, banksApi } from '../../api/endpoints';
import { AppCoveredProvider } from '../../components/AppModal';
import { __resetAppAlertForTests } from '../../lib/appAlert';
import { formatDate } from '../../lib/calendar';
import { reportTransportFailure } from '../../lib/monitoring';
import { aBank, aCard, anAccount, notKnown, TODAY } from '../../test/accountData';
import type { Account } from '../../types';
import { AccountSheet, type Face } from './AccountSheet';

jest.mock('../../api/endpoints', () => ({ accountsApi: { list: jest.fn(), update: jest.fn(), coverage: jest.fn() }, banksApi: { list: jest.fn() } }));
jest.mock('../../lib/revenueCat', () => ({ playIntroOffer: jest.fn() }));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../../lib/monitoring', () => ({ ...jest.requireActual('../../lib/monitoring'), reportTransportFailure: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ getParent: () => null, navigate: jest.fn() }) }));
const update = jest.mocked(accountsApi.update);
const list = jest.mocked(accountsApi.list);
const report = jest.mocked(reportTransportFailure);

const saved = jest.fn(), refreshAll = jest.fn(), onAnswered = jest.fn(), closed = jest.fn(), faces = jest.fn();
let reopen: (account: Account | null, face?: Face) => void;
let cover: (on: boolean) => void;
/** The screen's own part: what is open, and which face of it. */
function Screen({ first, start }: { first: Account; start: Face }) {
  const [open, setOpen] = useState<Account | null>(first);
  const [face, setFace] = useState(start);
  const [covered, setCovered] = useState(false);
  reopen = (account, next) => { setOpen(account); if (next) setFace(next); };
  cover = setCovered;
  return (
    <AppCoveredProvider value={covered}>
      <AccountSheet
        screen={{ open, close: () => { closed(); setOpen(null); }, retry: jest.fn(), statementsFor: () => [], statementsFailed: false, saved, refreshAll, accounts: [], full: false, readPlanAgain: jest.fn(), added: jest.fn(), removed: jest.fn() }}
        face={face} onFace={(next) => { faces(next); setFace(next); }} asks={() => false} onAnswered={onAnswered}
        today={TODAY} onClosed={jest.fn()}
      />
    </AppCoveredProvider>
  );
}
async function show(account: Account, face: Face) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<Screen first={account} start={face} />, { wrapper });
  // The list of banks comes a moment later.
  await act(async () => { await new Promise((done) => { setTimeout(done, 5); }); });
}
const field = (label: string) => view.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);
const button = (name: string | RegExp) => view.getByRole('button', { name });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.press(button(name)); }); };
const save = () => press('Save');
/** The names of the fields the form moved the focus to. Every made-up text field shares one `focus`. */
const focused = () => {
  const { focus } = view.UNSAFE_root.findAll((n) => typeof n.instance?.focus === 'function' && n.props.accessibilityLabel)[0].instance;
  return jest.mocked(focus).mock.contexts.map((input: { props: { accessibilityLabel: string } }) => input.props.accessibilityLabel);
};
const sent = () => update.mock.lastCall![1];
const refusal = (errorCode: string, status = 409, message = 'x') => ({ response: { status, data: { errorCode, message } } });
const warning = () => view.queryByText(/Check this against your statement\./);
const androidBack = () => act(() => { view.UNSAFE_getByType(Modal).props.onRequestClose({}); });
const outside = () => fireEvent.press(view.getByTestId('sheet-backdrop', { includeHiddenElements: true }));
/** An answer that arrives when the test says so. */
function held() {
  let answer: (a: Account) => void = () => {}, fail: (e: unknown) => void = () => {};
  update.mockReturnValueOnce(new Promise((yes, no) => { answer = yes; fail = no; }));
  return { answer: (a: Account) => act(async () => { answer(a); }), fail: (e: unknown) => act(async () => { fail(e); }) };
}

const salary = anAccount('a1', 'Salary', {
  balance: 82416.4, accountNumberMasked: 'XX4821', ifscCode: 'ABCD0XXXXXX', accountHolderName: 'Sample Person', branchName: 'Sample Road', version: 7,
});
const card = aCard('c1', 'Travel', { creditLimit: 150000, dueDate: '2027-01-04', version: 3 });
const unnamed = { ...salary, bank: aBank('OTHER', null) };
const same = { name: 'Salary', accountType: 'SAVINGS', version: 7 };

beforeEach(() => {
  jest.clearAllMocks();
  __resetAppAlertForTests();
  list.mockReset();
  update.mockReset().mockResolvedValue({ ...salary, version: 8 });
  jest.mocked(banksApi.list).mockResolvedValue([aBank('SAMPLE', 'Sample Bank'), aBank('SECOND', 'Second Bank')]);
});
afterEach(() => jest.restoreAllMocks());

describe('editing', () => {
  it('shows what is known, and saves only what changed, with the version that was open', async () => {
    await show(salary, 'edit');
    expect(view.getByRole('header', { name: 'Edit details' })).toBeOnTheScreen();
    expect(view.getByText('Salary')).toBeOnTheScreen();
    expect(field('Account name').props.value).toBe('Salary');
    expect(field('Last 4 digits').props.value).toBe('4821');
    expect(field('IFSC').props.value).toBe('ABCD0XXXXXX');
    expect(view.getByTestId('edit-bank-value')).toHaveTextContent('Sample Bank');
    expect(view.queryByLabelText('Credit limit')).toBeNull();
    expect(view.queryByText(/type/i)).toBeNull();
    expect(button('Save')).toBeDisabled();
    type('Branch', 'New Road');
    await save();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('a1', { ...same, branchName: 'New Road' });
    expect(saved).toHaveBeenCalledWith({ ...salary, version: 8 });
    expect(faces).toHaveBeenLastCalledWith('details');
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('sends no version to an older server', async () => {
    await show({ ...salary, version: undefined }, 'edit');
    type('Account name', 'Pay');
    await save();
    expect(sent()).toEqual({ name: 'Pay', accountType: 'SAVINGS' });
  });

  it.each([['Last 4 digits', '1111'], ['IFSC', 'WXYZ0XXXXXX'], ['Account holder', 'Someone']])('warns when the %s changes, until it is put back', async (label, text) => {
    await show(salary, 'edit');
    const was = field(label).props.value;
    expect(warning()).toBeNull();
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    type(label, text);
    expect(warning()).toBeOnTheScreen();
    expect(say).toHaveBeenCalledWith("Check this against your statement. We match new statements by these details. If they're wrong, the next one may open a second account.");
    type(label, was);
    expect(warning()).toBeNull();
  });

  it('warns when the bank changes, and sends it', async () => {
    await show(salary, 'edit');
    await press('Change bank');
    await press('Second Bank');
    expect(view.getByTestId('edit-bank-value')).toHaveTextContent('Second Bank');
    expect(warning()).toBeOnTheScreen();
    await save();
    expect(sent()).toEqual({ ...same, bankId: 'SECOND' });
  });

  it("does not warn for the name, the branch, or a card's limit and date", async () => {
    await show(salary, 'edit');
    type('Account name', 'Pay'); type('Branch', 'x');
    expect(warning()).toBeNull();
    view.unmount();
    await show(card, 'edit');
    expect(view.getByText("Statements don't update these two, so change them here.")).toBeOnTheScreen();
    for (const label of ['IFSC', 'Branch']) expect(view.queryByLabelText(label)).toBeNull();
    type('Credit limit', '1');
    await press('Clear Pay by');
    expect(warning()).toBeNull();
  });

  it("clears a card's limit and date", async () => {
    await show(card, 'edit');
    expect(field('Credit limit').props.value).toBe('1,50,000');
    await press('Clear Credit limit');
    expect(field('Credit limit').props.value).toBe('');
    expect(view.queryByRole('button', { name: 'Clear Credit limit' })).toBeNull();
    await press('Clear Pay by');
    await save();
    expect(sent()).toEqual({ name: 'Travel', accountType: 'CREDIT_CARD', version: 3, clearCreditLimit: true, clearDueDate: true });
  });

  it('empties the other details', async () => {
    await show(salary, 'edit');
    for (const label of ['Last 4 digits', 'IFSC', 'Branch']) type(label, '');
    type('Account holder', ' ');
    await save();
    expect(sent()).toEqual({ ...same, accountNumberMasked: '', ifscCode: '', accountHolderName: '', branchName: '' });
  });

  it('reads the limit and the date, and tidies the number and the IFSC', async () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    jest.mocked(DateTimePickerAndroid.open).mockImplementation(({ onChange }) => { onChange?.({ type: 'set' } as never, new Date(2027, 1, 4)); });
    await show(card, 'edit');
    type('Credit limit', '2,00,000');
    await press(/^Pay by: .*Change$/);
    await save();
    expect(sent()).toEqual({ name: 'Travel', accountType: 'CREDIT_CARD', version: 3, creditLimit: 200000, dueDate: '2027-02-04' });
    Platform.OS = os;
    view.unmount();
    await show(salary, 'edit');
    type('Last 4 digits', '1000 0000 9034'); type('IFSC', ' wxyz0xxxxxx ');
    expect(field('Last 4 digits').props.value).toBe('9034');
    await save();
    expect(sent()).toMatchObject({ accountNumberMasked: '••••9034', ifscCode: 'WXYZ0XXXXXX' });
  });

  it('treats a stored limit of 0 as none, and a comma or a space as no change', async () => {
    await show({ ...card, creditLimit: 0 }, 'edit');
    expect(field('Credit limit').props.value).toBe('');
    type('Credit limit', '0');
    expect(button('Save')).toBeDisabled();
    view.unmount();
    await show(card, 'edit');
    type('Credit limit', '150000'); type('Account name', 'Travel ');
    expect(button('Save')).toBeDisabled();
  });

  it.each([
    [card, 'Credit limit', '12,50', 'Enter the limit in rupees, like 150000.'],
    [salary, 'Last 4 digits', '12', 'Enter all 4 digits, or leave it empty.'],
    [salary, 'IFSC', 'ABC', 'An IFSC has 4 letters, a zero, then 6 letters or numbers.'],
    [salary, 'Account name', ' ', 'Enter a name.'],
  ])('does not save what it cannot read, and goes to that field (%#)', async (account, label, text, words) => {
    await show(account, 'edit');
    type(label, text);
    await save();
    expect(view.getByText(words)).toBeOnTheScreen();
    expect(field(label).props.accessibilityHint).toBe(words);
    expect(focused()).toEqual([label]);
    expect(update).not.toHaveBeenCalled();
    type(label, label === 'Credit limit' ? '1' : 'x');
    expect(view.queryByText(words)).toBeNull();
  });

  it('goes to the first of two fields it cannot read, and shows both problems', async () => {
    await show(salary, 'edit');
    type('IFSC', 'ABC'); type('Last 4 digits', '12');
    await save();
    expect(focused()).toEqual(['Last 4 digits']);
    for (const words of [/^Enter all 4 digits/, /^An IFSC has 4 letters/]) expect(view.getByText(words)).toBeOnTheScreen();
  });

  it('has nothing to save once the bank is put back', async () => {
    await show(salary, 'edit');
    await press('Change bank');
    await press('Second Bank');
    await press('Change bank');
    await press('Sample Bank');
    expect(button('Save')).toBeDisabled();
    await press('Close');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('locks what Bank Sync set, says why, and still saves the name', async () => {
    await show({ ...salary, primarySource: 'ACCOUNT_AGGREGATOR' }, 'edit');
    for (const label of ['Last 4 digits', 'IFSC']) expect(view.queryByLabelText(label)).toBeNull();
    for (const line of ['Bank, Sample Bank', 'Last 4 digits, 4821', 'IFSC, ABCD0XXXXXX']) expect(view.getByLabelText(line)).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'Change bank' })).toBeNull();
    expect(view.getByText('Set by Bank Sync, so it can’t be changed here.')).toBeOnTheScreen();
    type('Account name', 'Pay');
    await save();
    expect(sent()).toEqual({ ...same, name: 'Pay' });
  });

  it('keeps what was typed when the account changed meanwhile, and does not undo the other change', async () => {
    update.mockRejectedValueOnce(refusal('ACC_004'));
    list.mockResolvedValue([{ ...salary, name: 'Wages', branchName: 'Far Road', version: 9 }]);
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await save();
    expect(view.getByText('This account changed while the window was open, so nothing was saved. Account name is now "Wages". Check the details and save again.')).toBeOnTheScreen();
    expect(field('Account name').props.value).toBe('Pay');
    expect(field('Branch').props.value).toBe('Far Road');
    expect(saved).not.toHaveBeenCalled();
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('error');
    await save();
    expect(sent()).toEqual({ ...same, name: 'Pay', version: 9 });
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ bank: aBank('THIRD', 'Third Bank') }, 'Bank is now "Third Bank".'],
    [{ bank: aBank('OTHER', null) }, 'Bank is now "Other bank".'],
  ])('names the bank someone else chose (%#)', async (over, words) => {
    update.mockRejectedValueOnce(refusal('ACC_004'));
    list.mockResolvedValue([{ ...salary, ...over, version: 9 }]);
    await show(salary, 'edit');
    await press('Change bank');
    await press('Second Bank');
    await save();
    expect(view.getByText(new RegExp(words.replace('.', '\\.')))).toBeOnTheScreen();
    expect(view.getByTestId('edit-bank-value')).toHaveTextContent('Second Bank');
  });

  it('names only what reads differently from what was typed, with the date in words', async () => {
    update.mockRejectedValueOnce(refusal('ACC_004'));
    list.mockResolvedValue([{ ...card, name: 'Trips', creditLimit: 200000, dueDate: '2027-03-09', version: 9 }]);
    await show(card, 'edit');
    type('Account name', 'Trips'); type('Credit limit', '');
    await press('Clear Pay by');
    await save();
    expect(view.getByText(`This account changed while the window was open, so nothing was saved. Credit limit is now "2,00,000". Pay by is now "${formatDate('2027-03-09')}". Check the details and save again.`)).toBeOnTheScreen();
  });

  it('counts it as saved when the same change was already made somewhere else', async () => {
    const now = { ...salary, name: 'Pay', version: 9 };
    update.mockRejectedValueOnce(refusal('ACC_004'));
    list.mockResolvedValue([now]);
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await save();
    expect(saved).toHaveBeenCalledWith(now);
    expect(update).toHaveBeenCalledTimes(1);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
  });

  it('says why when the server refuses, and keeps the form open', async () => {
    update.mockRejectedValue(refusal('VALIDATION', 400, 'Name is too long'));
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await save();
    expect(view.getByText('Name is too long')).toBeOnTheScreen();
    expect(say).toHaveBeenCalledWith('Name is too long');
    expect(field('Account name').props.value).toBe('Pay');
    expect(saved).not.toHaveBeenCalled();
    type('Account name', 'Pa');
    expect(view.queryByText('Name is too long')).toBeNull();
  });

  it('keeps the account it started from when the list is read again under it', async () => {
    await show(salary, 'edit');
    type('Account name', 'Pay');
    act(() => reopen({ ...salary, branchName: 'Far Road', version: 9 }));
    await save();
    // The old version, so the server can refuse it: this form has not seen the other change.
    expect(sent()).toEqual({ ...same, name: 'Pay' });
  });

  it('shows the newest details while nothing is typed yet', async () => {
    await show(salary, 'edit');
    act(() => reopen({ ...salary, branchName: 'Far Road', version: 9 }));
    expect(field('Branch').props.value).toBe('Far Road');
    type('Account name', 'Pay');
    await save();
    expect(sent()).toEqual({ ...same, name: 'Pay', version: 9 });
  });
});

describe('answering "Which bank is this?"', () => {
  it('asks for the bank only, with nothing chosen beforehand', async () => {
    await show(unnamed, 'bank');
    expect(view.getByRole('header', { name: 'Which bank is this?' })).toBeOnTheScreen();
    expect(view.queryByLabelText('Account name')).toBeNull();
    expect(view.getByTestId('edit-bank-value')).toHaveTextContent('Not chosen yet');
    expect(button('Save')).toBeDisabled();
  });
  it('saves the bank, and that it was answered', async () => {
    await show(unnamed, 'bank');
    await press('Second Bank');
    expect(warning()).toBeNull();
    await save();
    expect(sent()).toEqual({ ...same, bankId: 'SECOND' });
    expect(onAnswered).toHaveBeenCalledWith('a1');
  });
  it('takes "Other bank" as an answer without a request', async () => {
    await show(unnamed, 'bank');
    await press('Other bank');
    await save();
    expect(onAnswered).toHaveBeenCalledWith('a1');
    expect(update).not.toHaveBeenCalled();
    expect(faces).toHaveBeenLastCalledWith('details');
  });
  it('keeps asking when it is closed, or the save fails', async () => {
    update.mockRejectedValue(refusal('VALIDATION', 400));
    await show(unnamed, 'bank');
    await press('Second Bank');
    await save();
    await press('Close');
    await press('Leave');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(onAnswered).not.toHaveBeenCalled();
  });
});

describe('correcting the balance', () => {
  const note = "It will show as entered by you on 29 December 2026. Older statements won't change it. A newer one will.";
  const overdrawn = () => view.getByRole('switch', { name: 'This account is overdrawn' });

  it('starts with the figure there is, and says what saving does', async () => {
    await show(salary, 'balance');
    expect(view.getByRole('header', { name: 'What is in it today?' })).toBeOnTheScreen();
    expect(view.getByText('Copy it from your bank app. Fynora has ₹82,416.40 now.')).toBeOnTheScreen();
    expect(field('Balance').props).toMatchObject({ value: '82,416.40', keyboardType: 'decimal-pad', selectTextOnFocus: true });
    expect(overdrawn().props.value).toBe(false);
    expect(view.getByText(note)).toBeOnTheScreen();
  });

  it('starts empty when the balance is not known', async () => {
    await show(aCard('c1', 'Travel', notKnown), 'balance');
    expect(view.getByRole('header', { name: 'How much do you owe today?' })).toBeOnTheScreen();
    expect(view.getByText('Copy it from your card app.')).toBeOnTheScreen();
    expect(field('Amount owed').props.value).toBe('');
  });

  it.each([['1,00,396.53', 100396.53], ['0', 0], ['750', 750]])('saves %s with the version that was open', async (text, balance) => {
    await show(salary, 'balance');
    type('Balance', text);
    await save();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('a1', { ...same, balance });
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('draws the bank like the boxes around it', async () => {
    await show(salary, 'edit');
    const own = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style);
    const [bank, digits] = [own(view.getByText('Bank')), own(view.getByText('Last 4 digits'))];
    expect(bank).toEqual(digits);
  });

  it('sends a figure for a balance that is not known, even the one the server had worked out', async () => {
    await show({ ...salary, ...notKnown, balance: 4321 }, 'balance');
    expect(field('Balance').props.value).toBe('');
    type('Balance', '4321');
    await save();
    expect(update).toHaveBeenCalledWith('a1', { ...same, balance: 4321 });
  });

  it.each(['12,50', 'abc', '', '-500'])('keeps the form open for "%s"', async (text) => {
    await show(salary, 'balance');
    type('Balance', text);
    await save();
    const words = 'Enter the amount in rupees, like 12345.67. If the account is overdrawn, turn on the switch below.';
    expect(view.getByText(words)).toBeOnTheScreen();
    expect(field('Balance').props.accessibilityHint).toBe(words);
    expect(focused()).toEqual(['Balance']);
    expect(update).not.toHaveBeenCalled();
    type('Balance', '5');
    expect(view.queryByText(words)).toBeNull();
  });

  it('keeps the switch level with its words', async () => {
    await show(salary, 'balance');
    expect(overdrawn()).toHaveStyle({ alignSelf: 'center' });
  });

  it('sends a minus with the switch on, and never a minus zero', async () => {
    await show(salary, 'balance');
    type('Balance', '500');
    fireEvent(overdrawn(), 'valueChange', true);
    await save();
    expect(sent().balance).toBe(-500);
    view.unmount();
    await show(salary, 'balance');
    type('Balance', '0');
    fireEvent(overdrawn(), 'valueChange', true);
    await save();
    expect(Object.is(sent().balance, 0)).toBe(true);
  });

  it('starts with the switch on for an account that is overdrawn', async () => {
    await show({ ...salary, balance: -500 }, 'balance');
    expect(field('Balance').props.value).toBe('500.00');
    expect(overdrawn().props.value).toBe(true);
    await save();
    expect(sent().balance).toBe(-500);
  });

  it('asks a card whether the bank owes, and a wallet neither', async () => {
    await show(aCard('c1', 'Travel', { balance: -500 }), 'balance');
    expect(view.getByText('Copy it from your card app. Fynora has ₹500.00 in credit now.')).toBeOnTheScreen();
    expect(view.getByRole('switch', { name: 'The bank owes me' }).props.value).toBe(true);
    view.unmount();
    await show(anAccount('w1', 'Purse', { accountType: 'WALLET' }), 'balance');
    expect(view.getByText(/^Copy it from your wallet app\./)).toBeOnTheScreen();
    expect(view.queryByRole('switch')).toBeNull();
    type('Balance', 'x');
    await save();
    expect(view.getByText('Enter the amount in rupees, like 12345.67.')).toBeOnTheScreen();
  });

  it('does not lose the minus of a wallet that is below zero', async () => {
    await show(anAccount('w1', 'Purse', { accountType: 'WALLET', balance: -20 }), 'balance');
    expect(overdrawn().props.value).toBe(true);
  });

  it.each(['ACC_004', 'CONFLICT'])('keeps what was typed when the account changed meanwhile, and Save then works (%s)', async (code) => {
    update.mockRejectedValueOnce(refusal(code));
    list.mockResolvedValue([{ ...salary, balance: 900, version: 9 }]);
    await show(salary, 'balance');
    type('Balance', '750');
    fireEvent(overdrawn(), 'valueChange', true);
    await save();
    expect(view.getByText('This account changed while the window was open, so nothing was saved. Fynora has ₹900.00 now. Check your figure and save again.')).toBeOnTheScreen();
    expect(field('Balance').props.value).toBe('750');
    expect(overdrawn().props.value).toBe(true);
    await save();
    expect(sent()).toMatchObject({ balance: -750, version: 9 });
  });

  it('gives no figure for a balance that is no longer known', async () => {
    update.mockRejectedValueOnce(refusal('ACC_004'));
    list.mockResolvedValue([{ ...salary, ...notKnown, version: 9 }]);
    await show(salary, 'balance');
    await save();
    expect(view.getByText('This account changed while the window was open, so nothing was saved. Check your figure and save again.')).toBeOnTheScreen();
  });

  it('says when the account has gone, and when nothing could be read', async () => {
    update.mockRejectedValue(refusal('ACC_004'));
    list.mockResolvedValueOnce([]).mockRejectedValue(new Error('offline'));
    await show(salary, 'balance');
    await save();
    expect(view.getByText('This account is no longer here, so nothing was saved.')).toBeOnTheScreen();
    await save();
    expect(view.getByText("This account changed while the window was open, so nothing was saved. We couldn't read it again. Please try again.")).toBeOnTheScreen();
  });

  it('counts it as saved when a first try whose answer was lost did save it', async () => {
    update.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(refusal('ACC_004'));
    const now = { ...salary, balance: 750, version: 8, balanceSource: 'TYPED' as const, balanceAsOf: TODAY };
    list.mockResolvedValue([now]);
    await show(salary, 'balance');
    type('Balance', '750');
    await save();
    expect(view.getByText("We couldn't save this. Please try again.")).toBeOnTheScreen();
    await save();
    expect(saved).toHaveBeenCalledWith(now);
    // It is known by now, so closing does not read everything once more.
    await press('Close');
    expect(refreshAll).not.toHaveBeenCalled();
  });

  it.each([
    ['from a statement', { balanceSource: 'STATEMENT' as const, balanceAsOf: TODAY }],
    ['typed on an earlier day', { balanceSource: 'TYPED' as const, balanceAsOf: '2026-12-01' }],
    ['but another one, typed today,', { balanceSource: 'TYPED' as const, balanceAsOf: TODAY, balance: 751 }],
  ])('does not count the same figure %s as entered today', async (_, over) => {
    update.mockRejectedValueOnce(refusal('ACC_004'));
    list.mockResolvedValue([{ ...salary, balance: 750, version: 8, ...over }]);
    await show(salary, 'balance');
    type('Balance', '750');
    await save();
    expect(saved).not.toHaveBeenCalled();
  });
});

describe('leaving a form', () => {
  const question = () => view.queryByText('Leave without saving?');
  const ways: [string, () => unknown, 'closes' | 'details'][] = [
    ['Back', () => press('Back'), 'details'], ['Close', () => press('Close'), 'closes'],
    ['a tap outside', outside, 'closes'], ["Android's back", androidBack, 'details'],
  ];
  const left = (how: 'closes' | 'details') => (how === 'closes' ? closed.mock.calls.length : faces.mock.calls.length);

  it.each(ways)('%s goes at once with nothing changed', async (_, go, how) => {
    await show(salary, 'edit');
    await go();
    expect(question()).toBeNull();
    expect(left(how)).toBe(1);
    expect(refreshAll).not.toHaveBeenCalled();
  });

  it.each(ways)('%s asks first once something is typed', async (_, go, how) => {
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await go();
    expect(question()).toBeOnTheScreen();
    expect(left(how)).toBe(0);
    await press('Keep editing');
    expect(question()).toBeNull();
    expect(field('Account name').props.value).toBe('Pay');
    await go();
    await press('Leave');
    expect(left(how)).toBe(1);
    expect(update).not.toHaveBeenCalled();
  });

  it('asks once for two quick presses, and not when the change was undone', async () => {
    await show(salary, 'balance');
    type('Balance', '750');
    act(() => { outside(); outside(); });
    await press('Keep editing');
    expect(question()).toBeNull();
    type('Balance', '82,416.40');
    await press('Close');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('does not ask about a form that was already left', async () => {
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await press('Back');
    await press('Leave');
    await press('Close');
    expect(question()).toBeNull();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('is not left by a tap that comes right after Save', async () => {
    const answer = held();
    await show(salary, 'balance');
    act(() => { fireEvent.press(button('Save')); outside(); });
    expect(closed).not.toHaveBeenCalled();
    await answer.answer(salary);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('counts the switch, and a chosen bank, as a change', async () => {
    await show(salary, 'balance');
    fireEvent(view.getByRole('switch'), 'valueChange', true);
    await press('Back');
    expect(question()).toBeOnTheScreen();
    await press('Leave');
    view.unmount();
    await show(unnamed, 'bank');
    await press('Other bank');
    await press('Back');
    expect(question()).toBeOnTheScreen();
  });

  it.each(ways)('%s does nothing while saving, and neither does a second Save', async (_, go, how) => {
    const answer = held();
    await show(salary, 'edit');
    type('Account name', 'Pay');
    act(() => { const b = button('Save'); fireEvent.press(b); fireEvent.press(b); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(button(/^Saving/)).toBeDisabled();
    await (how === 'closes' ? act(async () => outside()) : androidBack());
    if (_ === 'Back' || _ === 'Close') expect(button(_)).toBeDisabled(); else await go();
    expect(question()).toBeNull();
    expect(left(how)).toBe(0);
    await answer.answer(salary);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it.each([['edit', 'Account name', 'Pay'], ['balance', 'Balance', '750']] as const)('takes no typing while it saves, as it would be lost (%s)', async (face, label, text) => {
    const answer = held();
    await show(salary, face);
    type(label, text);
    await save();
    type(label, '1');
    expect(field(label).props.value).toBe(text);
    // The switch, the date and the bank list are off with it.
    expect(view.getByTestId('form-fields').props.pointerEvents).toBe('none');
    await answer.answer(salary);
  });

  it('reads everything again when it is left after a try with no answer', async () => {
    update.mockRejectedValue(new Error('offline'));
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await save();
    expect(report).toHaveBeenCalledWith(expect.any(Error), 'accounts:edit', expect.any(Number));
    expect(refreshAll).not.toHaveBeenCalled();
    await press('Close');
    await press('Leave');
    expect(refreshAll).toHaveBeenCalledTimes(1);
  });
  it('does not when the server said no', async () => {
    update.mockRejectedValue(refusal('VALIDATION', 400));
    await show(salary, 'balance');
    await save();
    await press('Close');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(refreshAll).not.toHaveBeenCalled();
  });

  it('starts afresh when it is opened again, even before it has slid away', async () => {
    update.mockRejectedValue(refusal('VALIDATION', 400, 'Too big'));
    await show(salary, 'balance');
    type('Balance', '750');
    await save();
    await press('Close');
    await press('Leave');
    act(() => reopen(salary, 'balance'));
    expect(field('Balance').props.value).toBe('82,416.40');
    expect(view.queryByText('Too big')).toBeNull();
    await press('Close');
    expect(question()).toBeNull();
  });
});

describe('while a form is open', () => {
  it('keeps what was typed when the app locks to fetch the figure from the bank app', async () => {
    await show(salary, 'balance');
    type('Balance', '750');
    act(() => cover(true));
    await act(async () => { view.UNSAFE_queryAllByType(Modal)[0]?.props.onDismiss?.(); });
    act(() => cover(false));
    await act(async () => {});
    expect(field('Balance').props.value).toBe('750');
    await press('Close');
    expect(view.getByText('Leave without saving?')).toBeOnTheScreen();
  });

  it('is still saving after the app was locked in the middle of it', async () => {
    const answer = held();
    await show(salary, 'balance');
    type('Balance', '750');
    await save();
    act(() => cover(true));
    act(() => cover(false));
    await act(async () => {});
    expect(button(/^Saving/)).toBeDisabled();
    await answer.answer(salary);
    expect(update).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(faces).toHaveBeenLastCalledWith('details');
  });

  it('closes without a question when the account is gone', async () => {
    await show(salary, 'edit');
    type('Account name', 'Pay');
    act(() => reopen(null));
    expect(view.UNSAFE_getByType(Modal).props.visible).toBe(false);
    expect(view.queryByText('Leave without saving?')).toBeNull();
  });

  it('an answer that comes when another account is open does not move that one', async () => {
    const answer = held();
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await save();
    act(() => reopen(card, 'edit'));
    expect(button('Save')).toBeDisabled();
    expect(within(view.getByTestId('account-sheet')).getByText('Travel')).toBeOnTheScreen();
    await answer.answer(salary);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(faces).not.toHaveBeenCalled();
    expect(field('Account name').props.value).toBe('Travel');
  });

  it('a refusal that comes when another account is open says nothing there', async () => {
    const answer = held();
    await show(salary, 'edit');
    type('Account name', 'Pay');
    await save();
    act(() => reopen(card, 'edit'));
    type('Account name', 'Trips');
    await answer.fail(refusal('VALIDATION', 400, 'Name is too long'));
    expect(view.queryByText('Name is too long')).toBeNull();
    expect(field('Account name').props.value).toBe('Trips');
  });
});

it('waits for the account to be read before the form is used again after a refusal', async () => {
  update.mockRejectedValueOnce(refusal('ACC_004'));
  let answer: (a: Account[]) => void = () => {};
  list.mockReturnValue(new Promise((yes) => { answer = yes; }));
  await show(salary, 'edit');
  type('Account name', 'Pay');
  await save();
  expect(button(/^Saving/)).toBeDisabled();
  await act(async () => { answer([{ ...salary, version: 9 }]); });
  await waitFor(() => expect(button('Save')).toBeEnabled());
});
