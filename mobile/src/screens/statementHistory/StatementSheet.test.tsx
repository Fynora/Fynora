import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Modal, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen as view, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED } from '../../api/errorCodes';
import { FaceSheet, SHEET_CLOSE_MS } from '../../components/sheet/FaceSheet';
import { AppAlert } from '../../lib/appAlert';
import { aCoverage, aGroup, aStatement, aTransaction } from '../../test/statementData';
import type { AccountStatementGroup, Transaction } from '../../types';
import { StatementSheet } from './StatementSheet';
import { useStatementActions } from './useStatementActions';
import { useStatementScreen } from './useStatementScreen';

jest.mock('../../api/endpoints', () => ({
  accountsApi: { coverage: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
  statementImportsApi: { listGroupedByAccount: jest.fn(), transactions: jest.fn(), reimport: jest.fn(), remove: jest.fn(), downloadFile: jest.fn(), downloadSummary: jest.fn() },
}));
const mockTabs = jest.fn();
const mockMore = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ getParent: () => ({ navigate: mockTabs }), navigate: mockMore }) }));
const api = jest.mocked(statementImportsApi);
const coverage = jest.mocked(accountsApi.coverage);
const plans = jest.mocked(entitlementsApi.mine);

const many = (n: number, over: (i: number) => Partial<Transaction> = () => ({})) =>
  Array.from({ length: n }, (_, i) => aTransaction(`t${i}`, `2026-03-${String(i + 1).padStart(2, '0')}`, 100, 'EXPENSE', over(i)));
const refusal = (errorCode: string, status = 422) => Object.assign(new Error('Request failed'), { isAxiosError: true, response: { status, data: { errorCode, message: 'server words' } } });
const march = aStatement('mar', '2026-03-01', '2026-03-31', {
  displayTitle: 'SBI Savings ••4821', displaySubtitle: 'Mar 2026 statement', openingBalance: 1000, closingBalance: 850.5, transactionsSkipped: 2, duplicateCount: 1,
});
const april = aStatement('apr', '2026-04-01', '2026-04-30');
const account = (statements = [march, april], over: Partial<AccountStatementGroup> = {}) => aGroup('sbi', 'SBI Savings', statements, over);

let control: { screen: ReturnType<typeof useStatementScreen>; actions: ReturnType<typeof useStatementActions> };
const onClosed = jest.fn();
function Harness() {
  const screen = useStatementScreen();
  const actions = useStatementActions({ openId: screen.open?.kind === 'statement' ? screen.open.statement.id : null, onClose: screen.close, onGone: () => screen.setGone(true) });
  control = { screen, actions };
  return <StatementSheet screen={screen} actions={actions} onClosed={onClosed} />;
}
async function open(id: string | null, group: AccountStatementGroup, gaps: Parameters<typeof aCoverage>[1] = [], approximate: Parameters<typeof aCoverage>[2] = {}) {
  api.listGroupedByAccount.mockResolvedValue([group]);
  coverage.mockResolvedValue(aCoverage(group, gaps, approximate));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<Harness />, { wrapper });
  await waitFor(() => { expect(control.screen.status).toBe('ready'); expect(control.screen.checkingGaps).toBe(false); });
  act(() => (id === null ? control.screen.openGap(control.screen.rows[0].gaps[0]) : control.screen.openStatement(id)));
  await act(async () => {});
}
const loaded = () => waitFor(() => expect(view.queryByTestId('transactions-loading')).not.toBeOnTheScreen());
// A tap outside closes it; a screen reader has the Close button instead.
const outside = () => view.getByTestId('sheet-backdrop', { includeHiddenElements: true });
const button = (name: string | RegExp) => view.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  api.transactions.mockResolvedValue(many(2));
  api.reimport.mockReset();
  api.downloadFile.mockReset().mockResolvedValue(undefined);
  plans.mockResolvedValue({ planCode: 'PLUS', planName: 'Plus', features: { STATEMENT_SUMMARY_PDF: true, EXTENDED_HISTORY: true } });
});

describe('a statement', () => {
  it('says what it is, its balances, what it holds and where it came from', async () => {
    api.transactions.mockResolvedValue([
      aTransaction('a', '2026-03-02', 100.25), aTransaction('b', '2026-03-09', 50, 'INCOME'),
      aTransaction('c', '2026-03-05', 900, 'EXPENSE', { reconciliationStatus: 'DUPLICATE' }),
    ]);
    await open('mar', account());
    await loaded();
    expect(view.getAllByRole('header')[0]).toHaveTextContent('Mar 2026 statement');
    for (const text of ['SBI Savings, 1 to 31 March 2026', '₹1,000.00', '₹850.50', '3 transactions from this statement', '₹100.25 out, ₹50.00 in',
      '2 transactions left out when you imported it.', '1 looks like a transaction you already have.', 'Imported 1 Dec 2026. Uploaded as mar.pdf']) {
      expect(view.getByText(text)).toBeOnTheScreen();
    }
    expect(view.getByText(/Groceries, Duplicate, not counted/)).toBeOnTheScreen();
    expect(view.getAllByText(/^Shop/).map((x) => x.props.children)).toEqual(['Shop b', 'Shop c', 'Shop a']);
  });
  it('gives the heading the full width at big text, with every button still there', async () => {
    const size = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 3.1 });
    await open('mar', account());
    expect(StyleSheet.flatten(view.getByTestId('sheet-header').props.style).flexDirection).toBe('column-reverse');
    expect(view.getAllByRole('header')[0].props.maxFontSizeMultiplier).toBe(1.8);
    for (const name of ['Statement before', 'Statement after', 'Close']) expect(button(name)).toBeOnTheScreen();
    fireEvent.press(button('Import this file again'));
    expect(button('Close')).toBeOnTheScreen();
    fireEvent.press(button('Back'));
    expect(button('Statement before')).toBeOnTheScreen();
    size.mockRestore();
  });
  it('puts a transaction\'s amount under its words at big text, and never cuts its name', async () => {
    const size = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 1.5 });
    await open('mar', account());
    await loaded();
    const words = () => view.getAllByTestId('transaction-words')[0];
    expect(within(words()).queryByText(/₹100\.00/)).toBeNull();
    view.unmount();
    size.mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 1.6 });
    await open('mar', account());
    await loaded();
    expect(within(words()).getByText(/₹100\.00/)).toBeOnTheScreen();
    expect(within(words()).getByText(/^Shop/).props.numberOfLines).toBeUndefined();
    size.mockRestore();
  });
  it('says a failed delete beside Delete, which a long list puts far from the files', async () => {
    api.remove.mockRejectedValueOnce(new Error('offline'));
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    await open('mar', account());
    await loaded();
    fireEvent.press(button('Delete statement'));
    await act(async () => { alert.mock.calls[0][2]![1].onPress!(); });
    alert.mockRestore();
    const spoken = JSON.stringify(view.UNSAFE_root.findAll((n) => typeof n.type === 'string'
      && (['Import this file again', 'Delete statement'].includes(n.props.accessibilityLabel) || n.props.accessibilityRole === 'alert')).map((n) => n.props.accessibilityLabel ?? 'alert'));
    expect(spoken).toBe('["Import this file again","alert","Delete statement"]');
    expect(view.getByRole('alert')).toHaveTextContent("We couldn't delete this statement. Please try again.");
  });
  it('has a total due and a due date for a card, not balances', async () => {
    await open('mar', account([aStatement('mar', '2026-03-01', '2026-03-31', { totalAmountDue: 4200, paymentDueDate: '2026-04-18', closingBalance: 1 })], { accountType: 'CREDIT_CARD' }));
    expect(view.getByLabelText('Total due, ₹4,200.00')).toBeOnTheScreen();
    expect(view.getByLabelText('Due date, 18 Apr 2026')).toBeOnTheScreen();
    expect(view.queryByText(/balance/i)).toBeNull();
  });
  it('shows five, then all, and starts short again for the next statement', async () => {
    api.transactions.mockResolvedValue(many(8));
    await open('mar', account());
    await loaded();
    expect(view.getAllByText(/^Shop/)).toHaveLength(5);
    fireEvent.press(button('Show all 8'));
    expect(view.getAllByText(/^Shop/)).toHaveLength(8);
    fireEvent.press(button('Show fewer'));
    expect(view.getAllByText(/^Shop/)).toHaveLength(5);
    fireEvent.press(button('Show all 8'));
    fireEvent.press(button('Statement after'));
    await waitFor(() => expect(view.getAllByText(/^Shop/)).toHaveLength(5));
  });
  it('never calls a failed load empty, and tries again', async () => {
    api.transactions.mockRejectedValue(new Error('down'));
    await open('mar', account());
    await waitFor(() => expect(view.getByText("We couldn't load these transactions.")).toBeOnTheScreen());
    expect(view.queryByText(/No transactions/)).toBeNull();
    api.transactions.mockResolvedValue([]);
    fireEvent.press(button(/Try again/i));
    await waitFor(() => expect(view.getByText('No transactions from this statement now')).toBeOnTheScreen());
    expect(view.queryByText(/ out, /)).toBeNull();
  });
  it("never has one statement's transactions under another's name", async () => {
    const answers: Record<string, (t: Transaction[]) => void> = {};
    api.transactions.mockImplementation((id) => new Promise((resolve) => { answers[id] = resolve; }));
    await open('mar', account());
    fireEvent.press(button('Statement after'));
    await act(async () => answers.mar([aTransaction('of march', '2026-03-02', 1)]));
    expect(view.getByText('SBI Savings, 1 to 30 April 2026')).toBeOnTheScreen();
    expect(view.queryByText('Shop of march')).toBeNull();
    expect(view.getByTestId('transactions-loading')).toBeOnTheScreen();
    await act(async () => answers.apr([aTransaction('of april', '2026-04-02', 1)]));
    await waitFor(() => expect(view.getByText('Shop of april')).toBeOnTheScreen());
  });
  it('has the error of its own download', async () => {
    api.downloadFile.mockRejectedValue(new Error('down'));
    await open('mar', account());
    await act(async () => fireEvent.press(button('Save or share original')));
    expect(view.getByRole('alert')).toHaveTextContent("We couldn't open the original file. Please try again.");
    fireEvent.press(button('Statement after'));
    expect(view.queryByRole('alert')).toBeNull();
  });
});

describe('the notes', () => {
  const old = aStatement('old', '2026-03-01', '2026-03-31', { supersededBy: 'mar' });
  it('lead from a replaced statement to the newer one and back', async () => {
    await open('old', account([march, old]));
    expect(view.getByText("Replaced. A newer statement took its place, so these transactions aren't counted.")).toBeOnTheScreen();
    expect(button('Import this file again')).toBeDisabled();
    expect(view.getByText('A newer statement replaced this one. Import that one again instead.')).toBeOnTheScreen();
    fireEvent.press(button('Open the newer one'));
    expect(view.getByText('This replaced an earlier copy.')).toBeOnTheScreen();
    fireEvent.press(button('See the earlier copy'));
    expect(button('Open the newer one')).toBeOnTheScreen();
  });
  it('say a file was imported twice only once both counts are known', async () => {
    let second: (t: Transaction[]) => void = () => {};
    api.transactions.mockImplementation((id) => (id === 'mar' ? Promise.resolve(many(3)) : new Promise((r) => { second = r; })));
    await open('mar', account([march, aStatement('again', '2026-03-01', '2026-03-31', { sameFileAs: 'mar' })]));
    expect(view.queryByText(/You imported this file/)).toBeNull();
    await act(async () => second(many(1)));
    expect(await view.findByText('You imported this file twice. The first holds 3 transactions now, the second 1. Deleting one removes only its own.')).toBeOnTheScreen();
    expect(button('Open the second')).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'Open the first' })).toBeNull();
  });
  it.each([
    ['PLUS', { EXTENDED_HISTORY: true }, 'Only March was added from this file. Import it again to add the rest.', false],
    ['FREE', {}, 'Only March was added from this file. Plus can add the rest.', true],
    [null, {}, 'Only March was added from this file.', false],
  ] as const)('say only one month was added: %s', async (planCode, features, text, link) => {
    if (planCode) plans.mockResolvedValue({ planCode, planName: planCode, features: { ...features } });
    else plans.mockRejectedValue(new Error('offline'));
    await open('mar', account([{ ...march, latestMonthOnly: true }]));
    expect(view.getByText(text)).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'See Plus' }) !== null).toBe(link);
  });
  it('say when the file prints no dates', async () => {
    await open('csv', account([aStatement('csv', null, null)]), [], { csv: ['2026-03-04', '2026-03-29'] });
    expect(view.getByText('SBI Savings, about 4 to 29 March 2026')).toBeOnTheScreen();
    expect(view.getByText('This file prints no dates. They come from its first and last transaction.')).toBeOnTheScreen();
  });
  it.each([
    [{ deleted: true, deletedAt: '2026-12-28T00:00:00Z' }, "You can't import this again because its account was deleted."],
    [{ primarySource: 'ACCOUNT_AGGREGATOR' as const }, "You can't import into an account that uses Bank Sync."],
  ])('say why importing again is off', async (over, why) => {
    await open('mar', account([march], over));
    expect(button('Import this file again')).toBeDisabled();
    expect(view.getByText(why)).toBeOnTheScreen();
  });
});

describe('a gap', () => {
  const both = [march, aStatement('may', '2026-05-01', '2026-05-31')];
  it('has the balances either side, and opens Import', async () => {
    await open(null, account(both), [['2026-04-01', '2026-04-30', 850.5, 700.25]]);
    expect(view.getByRole('header')).toHaveTextContent('No statement here');
    expect(view.getByText('SBI Savings, 1 to 30 April 2026')).toBeOnTheScreen();
    expect(view.getByLabelText('Difference, ₹150.25')).toBeOnTheScreen();
    fireEvent.press(button('Import a statement for these days'));
    expect(mockTabs).toHaveBeenCalledWith('Import');
    expect(control.screen.open).toBeNull();
  });
  it('has no balances for a card, or when one is not known', async () => {
    await open(null, account(both, { accountType: 'CREDIT_CARD' }), [['2026-04-01', '2026-04-30', 1, 2]]);
    expect(view.queryByText(/Balance/)).toBeNull();
    view.unmount();
    await open(null, account(both), [['2026-04-01', '2026-04-30', 1, null]]);
    expect(view.queryByText(/Balance/)).toBeNull();
  });
  it('is between its neighbours', async () => {
    await open('mar', account(both), [['2026-04-01', '2026-04-30']]);
    expect(button('Statement before')).toBeDisabled();
    fireEvent.press(button('Statement after'));
    expect(view.getByText('No statement here')).toBeOnTheScreen();
    fireEvent.press(button('Statement after'));
    expect(view.getByText('SBI Savings, 1 to 31 May 2026')).toBeOnTheScreen();
    expect(button('Statement after')).toBeDisabled();
  });
});

describe('importing again', () => {
  const field = () => view.queryByLabelText('Statement password');
  it('sends what the box holds when the keyboard sends it, even ahead of the screen', async () => {
    api.reimport.mockRejectedValue(refusal(PDF_PASSWORD_REQUIRED));
    await open('mar', account());
    fireEvent.press(button('Import this file again'));
    await act(async () => { fireEvent.press(button('Read it again')); });
    fireEvent.changeText(field()!, 'SYNTH-P');
    await act(async () => { fireEvent(field()!, 'submitEditing', { nativeEvent: { text: 'SYNTH-PW' } }); });
    expect(api.reimport).toHaveBeenLastCalledWith('mar', 'SYNTH-PW');
    const calls = api.reimport.mock.calls.length;
    await act(async () => { fireEvent(field()!, 'submitEditing', { nativeEvent: { text: '' } }); });
    expect(api.reimport).toHaveBeenCalledTimes(calls);
  });
  it('asks for the password only when the server does, keeps a wrong one, and closes when it works', async () => {
    api.reimport.mockRejectedValueOnce(refusal(PDF_PASSWORD_REQUIRED)).mockRejectedValueOnce(refusal(PDF_PASSWORD_INVALID)).mockResolvedValueOnce({ accountId: 'sbi', accountName: 'SBI Savings', staging: {} as never });
    await open('mar', account());
    fireEvent.press(button('Import this file again'));
    expect(view.getByRole('header')).toHaveTextContent('Import this file again?');
    expect(field()).toBeNull();
    await act(async () => fireEvent.press(button('Read it again')));
    expect(field()!.props).toMatchObject({ autoComplete: 'off', textContentType: 'none', secureTextEntry: true });
    expect(button('Read it again')).toBeDisabled();
    fireEvent.changeText(field()!, 'WRONG999');
    await act(async () => fireEvent.press(button('Read it again')));
    expect(view.getByText("That password didn't open this statement. Check it and try again.")).toBeOnTheScreen();
    expect(field()!.props.value).toBe('WRONG999');
    fireEvent.changeText(field()!, 'AAAA1234');
    await act(async () => fireEvent.press(button('Read it again')));
    expect(api.reimport).toHaveBeenLastCalledWith('mar', 'AAAA1234');
    expect(control.screen.open).toBeNull();
    expect(mockTabs).toHaveBeenCalledWith('Import', expect.anything());
  });
  it('cannot be left while the file is read', async () => {
    let fail: (e: unknown) => void = () => {};
    api.reimport.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    await open('mar', account());
    fireEvent.press(button('Import this file again'));
    await act(async () => fireEvent.press(button('Read it again')));
    for (const name of ['Back', 'Close']) expect(button(name)).toBeDisabled();
    fireEvent.press(outside());
    act(() => view.UNSAFE_getByType(Modal).props.onRequestClose({}));
    expect(view.getByText('Import this file again?')).toBeOnTheScreen();
    await act(async () => fail(new Error('down')));
    expect(view.getByRole('alert')).toHaveTextContent("We couldn't re-import this statement. Please try again.");
    expect(button('Close')).toBeEnabled();
  });
});

describe('Plus', () => {
  beforeEach(() => { plans.mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: {} }); });
  it('is explained in the same sheet, with the way back and to the plans', async () => {
    await open('mar', account());
    await act(async () => fireEvent.press(button('Fynora summary, part of Plus')));
    expect(view.getByRole('header')).toHaveTextContent('Fynora summary is part of Plus');
    expect(view.getByText('Your original file is always free to save.')).toBeOnTheScreen();
    expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    fireEvent.press(button('Back'));
    expect(view.getByText('Mar 2026 statement')).toBeOnTheScreen();
    await act(async () => fireEvent.press(button('Fynora summary, part of Plus')));
    fireEvent.press(button('See Plus'));
    expect(mockMore).toHaveBeenCalledWith('Subscription');
    expect(control.screen.open).toBeNull();
  });
  it("goes back one step at a time with Android's back button", async () => {
    await open('mar', account());
    await act(async () => fireEvent.press(button('Fynora summary, part of Plus')));
    const back = () => act(() => view.UNSAFE_getByType(Modal).props.onRequestClose({}));
    back();
    expect(view.getByText('Mar 2026 statement')).toBeOnTheScreen();
    back();
    expect(control.screen.open).toBeNull();
  });
});

describe('the sheet', () => {
  it('says how many go and how many come back when deleting', async () => {
    api.transactions.mockImplementation((id) => Promise.resolve(many(id === 'mar' ? 4 : 3)));
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    await open('mar', account([march, aStatement('old', '2026-03-01', '2026-03-31', { supersededBy: 'mar' })]));
    await waitFor(() => expect(view.getByText('4 transactions from this statement')).toBeOnTheScreen());
    fireEvent.press(button('Delete statement'));
    expect(alert.mock.calls[0][1]).toContain('the 4 transactions it added');
    expect(alert.mock.calls[0][1]).toContain('Its 3 transactions will count again.');
    alert.mockRestore();
  });
  it('closes from outside, then says it has gone, and does not empty on the way', async () => {
    await open('mar', account());
    jest.useFakeTimers();
    try {
      fireEvent.press(outside());
      expect(control.screen.open).toBeNull();
      expect(onClosed).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(SHEET_CLOSE_MS); });
      expect(onClosed).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it('keeps its title and what it held while it slides away', async () => {
    await open('mar', account());
    fireEvent.press(button('Close'));
    expect(control.screen.open).toBeNull();
    expect(view.UNSAFE_getByType(FaceSheet).props).toMatchObject({ open: false, heading: 'Mar 2026 statement', sub: 'SBI Savings, 1 to 31 March 2026' });
    expect(view.UNSAFE_getByType(FaceSheet).props.children.props).toMatchObject({ live: false, entry: { statement: { id: 'mar' } } });
  });
  it('tells a screen reader which statement an arrow opened', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    await open('apr', account());
    expect(say).not.toHaveBeenCalled();
    fireEvent.press(button('Statement before'));
    expect(say).toHaveBeenCalledWith('Mar 2026 statement');
    say.mockRestore();
  });
  it('is one modal, with nothing behind it to a screen reader', async () => {
    await open('mar', account());
    expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(within(view.getByTestId('statement-sheet')).getByText('Mar 2026 statement')).toBeOnTheScreen();
  });
});
