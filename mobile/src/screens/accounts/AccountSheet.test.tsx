import type { ReactNode } from 'react';
import { AccessibilityInfo, Modal, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen as view, waitFor, within } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { accountsApi } from '../../api/endpoints';
import { __resetAppAlertForTests } from '../../lib/appAlert';
import { trackNavigation } from '../../lib/trackNavigation';
import { aBank, aCard, anAccount, notKnown, TODAY } from '../../test/accountData';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import { light } from '../../theme/palette';
import type { Account, StatementSummary } from '../../types';
import { AccountSheet, type Face } from './AccountSheet';
import { DetailsFace } from './DetailsFace';

jest.mock('../../api/endpoints', () => ({ accountsApi: { coverage: jest.fn() }, banksApi: { list: () => Promise.resolve([]) } }));
jest.mock('../../lib/revenueCat', () => ({ playIntroOffer: jest.fn() }));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockTabs = jest.fn();
const mockMore = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ getParent: () => ({ navigate: mockTabs }), navigate: mockMore }) }));
const coverage = jest.mocked(accountsApi.coverage);
const copy = jest.mocked(Clipboard.setStringAsync);

const close = jest.fn(), retry = jest.fn(), onFace = jest.fn(), onClosed = jest.fn(), saved = jest.fn(), refreshAll = jest.fn();
interface Over { statements?: StatementSummary[] | null; failed?: boolean; asked?: boolean; face?: Face }
const sheet = (account: Account | null, { statements = [], failed = false, asked = false, face = 'details' }: Over = {}) => (
  <AccountSheet
    screen={{ open: account, close, retry, statementsFor: () => statements, statementsFailed: failed, saved, refreshAll, accounts: [], full: false, readPlanAgain: jest.fn(), added: jest.fn(), removed: jest.fn() }}
    face={face} onFace={onFace} asks={() => asked} onAnswered={jest.fn()} today={TODAY} onClosed={onClosed}
  />
);
async function show(account: Account | null, over?: Over) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(sheet(account, over), { wrapper });
  await act(async () => {});
}
const button = (name: string | RegExp) => view.getByRole('button', { name });
const noButton = (name: string | RegExp) => expect(view.queryByRole('button', { name })).toBeNull();
const buttons = () => within(view.getByTestId('account-sheet')).getAllByRole('button').map((b) => b.props.accessibilityLabel);
const month = (m: string, closingBalance: number) => aStatement(m, `${m}-01`, `${m}-28`, { closingBalance });
const months = [month('2026-09', 10), month('2026-10', 20), month('2026-11', 30)];

beforeEach(() => { jest.clearAllMocks(); __resetAppAlertForTests(); copy.mockResolvedValue(true); });
afterEach(() => jest.restoreAllMocks());

describe('the sheet', () => {
  it('is one modal with the account in its title, and no dots for a screen reader', async () => {
    await show(anAccount('a1', 'Salary', { accountNumberMasked: 'XXXXXX4821' }));
    expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(view.getByRole('header', { name: 'Salary' })).toBeOnTheScreen();
    expect(view.getByLabelText('Sample Bank ending 4821')).toHaveTextContent('Sample Bank ••4821');
  });
  it('says the bank is not known while the page is asking which it is', async () => {
    await show(anAccount('a1', 'Salary', { bank: aBank('OTHER', null) }), { asked: true });
    expect(view.getByText('Bank not known')).toBeOnTheScreen();
  });
  it('is not there with no account open', async () => {
    await show(null);
    expect(view.toJSON()).toBeNull();
  });
  it('closes from Close', async () => {
    await show(anAccount('a1', 'Salary'));
    fireEvent.press(button('Close'));
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('goes back to the details from another face', async () => {
    await show(anAccount('a1', 'Salary'), { face: 'edit' });
    noButton('Edit details');
    fireEvent.press(button('Back'));
    expect(onFace).toHaveBeenCalledWith('details');
    view.rerender(sheet(anAccount('a1', 'Salary')));
    noButton('Back');
  });
  it('keeps the account in it while it slides away, reads nothing more, then says it has gone', async () => {
    jest.useFakeTimers();
    await show(anAccount('a1', 'Salary'));
    view.rerender(sheet(null));
    expect(view.UNSAFE_getByType(Modal).props.visible).toBe(false);
    expect(onClosed).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(400));
    expect(onClosed).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });
  it('shows the newest figures of an account read again', async () => {
    await show(anAccount('a1', 'Salary'));
    view.rerender(sheet(anAccount('a1', 'Salary', { balance: 6100 })));
    expect(view.getByText('₹6,100.00')).toBeOnTheScreen();
  });
});

describe('the balance and where it comes from', () => {
  it.each([
    [{}, 'From your statement of 30 Nov 2026'],
    [{ paymentsAfterBalance: 2 }, 'Your statement of 30 Nov 2026, plus 2 transactions after it'],
    [{ balanceSource: 'TYPED', balanceAsOf: '2026-12-12' }, 'You entered this on 12 Dec 2026'],
    [{ balanceSource: 'ADDED_UP', balanceAsOf: null }, 'Worked out from your statements'],
  ] as [Partial<Account>, string][])('%o', async (over, words) => {
    await show(anAccount('a1', 'Salary', over));
    expect(view.getByText('₹5,000.00')).toBeOnTheScreen();
    expect(view.getByText(words)).toBeOnTheScreen();
  });

  it('has no empty line when an older server does not say where it comes from', async () => {
    await show(anAccount('a1', 'Salary', { balanceSource: undefined, balanceAsOf: undefined, paymentsAfterBalance: undefined }));
    expect(view.getByText('₹5,000.00')).toBeOnTheScreen();
    expect(view.queryByTestId('balance-source')).toBeNull();
  });

  it('asks for a balance that is not known first, and says what leaving it does', async () => {
    await show(anAccount('a1', 'Old', notKnown));
    expect(view.getByText('Balance not known')).toBeOnTheScreen();
    expect(view.queryByText(/₹/)).toBeNull();
    expect(view.getByText("Import a statement, or enter it yourself. Until then it's left out of your net worth.")).toBeOnTheScreen();
    expect(buttons()).toEqual(['Close', 'Enter the balance', 'Import a statement', 'Edit details', 'Delete account']);
    fireEvent.press(button('Enter the balance'));
    expect(onFace).toHaveBeenCalledWith('balance');
  });

  it('does not ask for another statement when the ones there do not show it', async () => {
    await show(aCard('c1', 'Travel', { ...notKnown, statementsCount: 1 }));
    expect(view.getByText("Your statement doesn't show what you owe. Until you enter it, it's left out of your net worth.")).toBeOnTheScreen();
    expect(button('Enter the amount')).toBeOnTheScreen();
  });

  it('says what a card owes, and how much of its limit that is', async () => {
    await show(aCard('c1', 'Card', { balance: 15000, creditLimit: 150000 }));
    expect(view.getByTestId('balance')).toHaveTextContent('₹15,000.00 owed');
    // Never broken in the middle of the amount.
    expect(view.getByTestId('balance').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
    expect(view.getByText('10% of the ₹1,50,000 limit')).toBeOnTheScreen();
    expect(StyleSheet.flatten(view.getByTestId('limit-used', { includeHiddenElements: true }).props.style).width).toBe('10%');
    expect(view.queryByTestId('limit-used')).toBeNull();
  });
  it('fills no more than the whole bar when a card is over its limit', async () => {
    await show(aCard('c1', 'Card', { balance: 180000, creditLimit: 150000 }));
    expect(view.getByText('120% of the ₹1,50,000 limit')).toBeOnTheScreen();
    expect(StyleSheet.flatten(view.getByTestId('limit-used', { includeHiddenElements: true }).props.style).width).toBe('100%');
  });
  it('does not call a card in credit owed', async () => {
    await show(aCard('c1', 'Card', { balance: -50, creditLimit: 150000 }));
    expect(view.getByTestId('balance')).toHaveTextContent('₹50.00 in credit');
    expect(view.queryByText(/% of the/)).toBeNull();
  });
  it('does not call money in a bank account owed, and shows an overdrawn one with its minus', async () => {
    await show(anAccount('a1', 'Salary', { balance: -20.5 }));
    expect(view.getByTestId('balance')).toHaveTextContent('-₹20.50');
  });

  it('says when it is old, and makes the import the main button', async () => {
    const colour = () => StyleSheet.flatten(button('Import a statement').props.style).backgroundColor;
    await show(anAccount('a1', 'Joint', { balanceAsOf: '2026-08-31' }));
    expect(view.getByTestId('old-balance')).toHaveTextContent('This balance is from 31 August 2026. It may have changed since. Import newer statements to bring it up to date.');
    expect(colour()).toBe(light.primary);
    view.rerender(sheet(anAccount('a1', 'Joint')));
    expect(view.queryByTestId('old-balance')).toBeNull();
    expect(colour()).not.toBe(light.primary);
  });
});

describe('the chart', () => {
  const chart = () => view.queryByTestId('balance-chart');

  it('is drawn from the statements, and leads to the import', async () => {
    await show(anAccount('a1', 'Salary', { statementsCount: 2 }), { statements: [months[0], month('2026-08', 5), months[2]] });
    expect(chart()!.props.accessibilityValue.text).toBe('November, ₹30.00');
    expect(coverage).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('month-2026-10', { includeHiddenElements: true }));
    fireEvent.press(button('Import it'));
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockTabs).toHaveBeenCalledWith('Import');
  });
  it("uses a card's total due", async () => {
    const due = months.map((s, i) => ({ ...s, closingBalance: null, totalAmountDue: 100 + i }));
    await show(aCard('c1', 'Card', { statementsCount: 3 }), { statements: due });
    expect(view.getByRole('header', { name: 'Total due on each statement, 2026' })).toBeOnTheScreen();
    expect(chart()!.props.accessibilityValue.text).toBe('November, ₹102.00');
  });
  it('waits for the statements without a word', async () => {
    await show(anAccount('a1', 'Salary', { statementsCount: 3 }), { statements: null });
    expect(chart()).toBeNull();
    expect(view.queryByText(/couldn't load/)).toBeNull();
  });
  it('gives way to a line and another try when the statements do not load', async () => {
    await show(anAccount('a1', 'Salary', { statementsCount: 3 }), { statements: null, failed: true });
    expect(view.getByText("We couldn't load your statements, so there's no chart.")).toBeOnTheScreen();
    fireEvent.press(button('Try again'));
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it('says nothing about statements an account does not have', async () => {
    await show(anAccount('a1', 'Purse', { accountType: 'WALLET' }), { statements: null, failed: true });
    expect(view.queryByText(/couldn't load/)).toBeNull();
  });
  it('starts afresh for another account', async () => {
    await show(anAccount('a1', 'Salary', { statementsCount: 3 }), { statements: months });
    fireEvent.press(view.getByTestId('month-2026-09', { includeHiddenElements: true }));
    expect(chart()!.props.accessibilityValue.text).toBe('September, ₹10.00');
    view.rerender(sheet(anAccount('a2', 'Joint', { statementsCount: 3 }), { statements: months }));
    expect(chart()!.props.accessibilityValue.text).toBe('November, ₹30.00');
  });

  const undated = [...months, aStatement('u', null, null, { closingBalance: 5 })];
  const placed = () => aCoverage(aGroup('a1', 'Salary', undated), [], { u: ['2026-12-02', '2026-12-20'] });
  const account = anAccount('a1', 'Salary', { statementsCount: 4 });
  it('places a statement that printed no dates, and draws nothing until it can', async () => {
    let answer: (c: ReturnType<typeof placed>) => void = () => {};
    coverage.mockReturnValue(new Promise((done) => { answer = done; }));
    await show(account, { statements: undated });
    expect(coverage).toHaveBeenCalledWith('a1');
    expect(chart()).toBeNull();
    expect(view.queryByText(/couldn't load/)).toBeNull();
    await act(async () => answer(placed()));
    await waitFor(() => expect(chart()!.props.accessibilityValue.text).toBe('December, ₹5.00'));
  });
  it('never calls that month missing when its dates do not load', async () => {
    coverage.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(placed());
    await show(account, { statements: undated });
    expect(await view.findByText("We couldn't load your statements, so there's no chart.")).toBeOnTheScreen();
    fireEvent.press(button('Try again'));
    await waitFor(() => expect(chart()!.props.accessibilityValue.text).toBe('December, ₹5.00'));
    expect(retry).not.toHaveBeenCalled();
  });
  it('does not wait for ever for those dates with no connection', async () => {
    onlineManager.setOnline(false);
    try {
      await show(account, { statements: undated });
      expect(view.getByText("We couldn't load your statements, so there's no chart.")).toBeOnTheScreen();
    } finally {
      onlineManager.setOnline(true);
    }
  });
  it('asks for no dates once the sheet is closing', async () => {
    // A real phone keeps drawing the face while it slides away; the test's modal does not, so it is drawn alone.
    const nothing = () => {};
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <DetailsFace
          account={account} today={TODAY} live={false} deleting={false} problem={null} statements={undated} statementsFailed={false} onRetryStatements={nothing} onImport={nothing}
          onTransactions={nothing} onStatements={nothing} onEnterBalance={nothing} onEdit={nothing} onDelete={nothing}
        />
      </QueryClientProvider>,
    );
    await act(async () => {});
    expect(view.getByText('4 statements')).toBeOnTheScreen();
    expect(coverage).not.toHaveBeenCalled();
  });
});

describe('where it leads', () => {
  it('to the import', async () => {
    await show(anAccount('a1', 'Salary'));
    fireEvent.press(button('Import a statement'));
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockTabs).toHaveBeenCalledWith('Import');
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
  });
  it('to its transactions, each time it is pressed', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1);
    await show(anAccount('a1', 'Salary', { transactionsCount: 1204 }));
    fireEvent.press(button('1,204 transactions'));
    now.mockReturnValue(2);
    fireEvent.press(button('1,204 transactions'));
    expect(mockTabs.mock.calls).toEqual([1, 2].map((nonce) => ['Transactions', { filters: { accountId: 'a1', label: 'Salary', nonce } }]));
    expect(close).toHaveBeenCalledTimes(2);
    expect(trackNavigation).toHaveBeenCalledWith('transactions', 'contextual');
  });
  it('to its statements', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(7);
    await show(anAccount('a1', 'Salary', { statementsCount: 1 }));
    fireEvent.press(button('1 statement'));
    expect(mockMore).toHaveBeenCalledWith('Statements', { accountId: 'a1', nonce: 7 });
    expect(close).toHaveBeenCalledTimes(1);
    expect(trackNavigation).toHaveBeenCalledWith('statement-history', 'contextual');
  });
  it('counts more than one', async () => {
    await show(anAccount('a1', 'Salary', { transactionsCount: 1, statementsCount: 12 }));
    expect(buttons()).toEqual(['Close', 'Import a statement', '1 transaction', '12 statements', 'Edit details', 'Correct the balance', 'Delete account']);
  });
  it('not to a list with nothing in it', async () => {
    await show(anAccount('a1', 'Purse'));
    noButton(/^\d/);
    view.rerender(sheet(anAccount('a1', 'Purse', { transactionsCount: 2 })));
    noButton(/^\d+ statement/);
    view.rerender(sheet(anAccount('a1', 'Purse', { statementsCount: 2 })));
    noButton(/transaction/);
  });
  it('not to the import when Bank Sync keeps the account up to date', async () => {
    const synced = anAccount('a1', 'Synced', { primarySource: 'ACCOUNT_AGGREGATOR', balanceAsOf: '2026-08-31', statementsCount: 2 });
    const gap = [month('2026-08', 5), months[0], months[2]];
    await show(synced, { statements: gap });
    fireEvent.press(view.getByTestId('month-2026-10', { includeHiddenElements: true }));
    noButton(/Import/);
    expect(view.getByTestId('old-balance')).not.toHaveTextContent(/Import/);
    view.rerender(sheet({ ...synced, aaSyncStale: true }, { statements: gap }));
    expect(button('Import a statement')).toBeOnTheScreen();
    expect(button('Import it')).toBeOnTheScreen();
  });
});

describe('what can be done', () => {
  it.each([[anAccount('a1', 'Salary'), 'Correct the balance'], [aCard('c1', 'Card'), 'Correct the amount owed']])('corrects a balance there is (%#)', async (account, name) => {
    await show(account);
    fireEvent.press(button(name));
    expect(onFace).toHaveBeenCalledWith('balance');
  });
  it('edits, and asks before it deletes', async () => {
    const account = anAccount('a1', 'Salary');
    await show(account);
    fireEvent.press(button('Edit details'));
    expect(onFace).toHaveBeenCalledWith('edit');
    expect(StyleSheet.flatten(view.getByText('Delete account').props.style).color).toBe(light.dangerInk);
    fireEvent.press(button('Delete account'));
    expect(view.getByText('Delete Salary from Fynora?')).toBeOnTheScreen();
  });
});

describe('the facts', () => {
  const card = aCard('c1', 'Card', {
    accountHolderName: 'Sample Person', accountNumberMasked: 'XX9034', creditLimit: 150000, dueDate: '2027-01-04', ifscCode: 'ABCD0XXXXXX', branchName: 'Sample Road',
  });
  const facts = () => within(view.getByTestId('facts')).getAllByLabelText(/, /).map((x) => x.props.accessibilityLabel);

  it('are what is known, in order', async () => {
    await show(card);
    expect(facts()).toEqual([
      'Account holder, Sample Person', 'Number ends in, 9034', 'Type, Credit card', 'Credit limit, ₹1,50,000', 'Pay by, 4 Jan 2027', 'IFSC, ABCD0XXXXXX', 'Branch, Sample Road',
    ]);
  });
  it('leave out what is not', async () => {
    await show(anAccount('a1', 'Salary'));
    expect(facts()).toEqual(['Type, Bank account']);
  });
  it.each([[TODAY, 'Pay by, 29 Dec 2026'], ['2026-12-04', 'Payment was due, 4 Dec 2026']])('call only a past date past (%s)', async (dueDate, words) => {
    await show({ ...card, dueDate });
    expect(facts()).toContain(words);
  });
  it('offer to add a limit a card does not have', async () => {
    await show(aCard('c1', 'Card'));
    expect(view.getByText('Credit limit')).toBeOnTheScreen();
    fireEvent.press(button('Add the credit limit'));
    expect(onFace).toHaveBeenCalledWith('edit');
  });
  it('copy the IFSC and say so', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await show(card);
    fireEvent.press(button('Copy IFSC'));
    expect(await view.findByText('Copied')).toBeOnTheScreen();
    expect(copy).toHaveBeenCalledWith('ABCD0XXXXXX');
    expect(announce).toHaveBeenCalledWith('Copied');
  });
  it('say when it could not be copied', async () => {
    copy.mockRejectedValue(new Error('no'));
    await show(card);
    fireEvent.press(button('Copy IFSC'));
    expect(await view.findByText("Couldn't copy")).toBeOnTheScreen();
  });
});
