import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, Modal, Platform, Text } from 'react-native';
import { act, fireEvent, render, renderHook, screen as view, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { accountsApi, dashboardApi, entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { SHEET_CLOSE_MS } from '../../components/sheet/FaceSheet';
import { __resetAppAlertForTests, getCurrentAppAlert } from '../../lib/appAlert';
import { reportTransportFailure } from '../../lib/monitoring';
import { anAccount, aSummary, notKnown, TODAY } from '../../test/accountData';
import type { Account } from '../../types';
import { AccountSheet, type Face } from './AccountSheet';
import { ScreenNote } from './ScreenNote';
import { useAccountForm } from './useAccountForm';
import { useAccountsScreen, type AccountsScreenState } from './useAccountsScreen';

jest.mock('../../api/endpoints', () => ({
  accountsApi: { list: jest.fn(), remove: jest.fn(), coverage: jest.fn() }, banksApi: { list: () => Promise.resolve([]) },
  dashboardApi: { summary: jest.fn() }, entitlementsApi: { mine: jest.fn() }, statementImportsApi: { listGroupedByAccount: jest.fn() },
}));
jest.mock('../../lib/revenueCat', () => ({ playIntroOffer: jest.fn() }));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../../lib/monitoring', () => ({ ...jest.requireActual('../../lib/monitoring'), reportTransportFailure: jest.fn() }));
const mockGo = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ getParent: () => ({ navigate: mockGo }), navigate: mockGo }) }));

const list = jest.mocked(accountsApi.list);
const remove = jest.mocked(accountsApi.remove);

const salary = anAccount('a1', 'Salary account', { balance: 100, transactionsCount: 3, statementsCount: 1 });
const joint = anAccount('a2', 'Joint');

let onScreen: AccountsScreenState;
const faces = jest.fn();
function Screen() {
  const [face, setFace] = useState<Face>('details');
  const data = useAccountsScreen();
  onScreen = data;
  return (
    <>
      <ScreenNote deleted={data.deleted} gone={data.gone} />
      {data.accounts.map((a) => <Text key={a.id}>row {a.id}</Text>)}
      <AccountSheet
        screen={data} face={face} onFace={(next) => { faces(next); setFace(next); }} asks={() => false} onAnswered={jest.fn()} today={TODAY} onClosed={jest.fn()}
      />
    </>
  );
}
const settle = (ms = 20) => act(async () => { await new Promise((done) => { setTimeout(done, ms); }); });
let client: QueryClient;
async function show(account: Account = salary, others: Account[] = [joint]) {
  list.mockResolvedValue([account, ...others]);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<Screen />, { wrapper });
  await waitFor(() => expect(onScreen.status).toBe('ready'));
  act(() => onScreen.choose(account.id));
  await settle();
  // From here on the server has only the others.
  list.mockResolvedValue(others);
}
const buttons = (name: string) => view.queryAllByRole('button', { name });
const press = async (name: string) => { await act(async () => { fireEvent.press(buttons(name)[0]); }); };
/** The button in the question box is the last of that name. */
const confirm = async () => { await act(async () => { fireEvent.press(buttons('Delete account').slice(-1)[0]); }); };
const asked = () => view.queryByText('Delete Salary account from Fynora?', { includeHiddenElements: true });
const isOpen = () => view.UNSAFE_getByType(Modal).props.visible;
const row = (id: string) => view.queryByText(`row ${id}`, { includeHiddenElements: true });
const said = (text: string) => view.queryByText(text, { includeHiddenElements: true });
const DELETED = 'Salary account was deleted from Fynora.';
const FAILED = "We couldn't delete this account. Please try again.";
const refusal = (status: number, errorCode?: string, message?: string) => ({ response: { status, data: { errorCode, message } } });
function held() {
  let answer: () => void = () => {}, fail: (e: unknown) => void = () => {};
  remove.mockReturnValueOnce(new Promise((yes, no) => { answer = () => yes({} as never); fail = no; }));
  return { answer: () => act(async () => { answer(); }), fail: (e: unknown) => act(async () => { fail(e); }) };
}

const os = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks();
  __resetAppAlertForTests();
  remove.mockReset().mockResolvedValue({} as never);
  jest.mocked(dashboardApi.summary).mockResolvedValue(aSummary());
  jest.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'FREE', planName: null, features: {} } as never);
  jest.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([]);
});
afterEach(() => { Platform.OS = os; client.clear(); jest.restoreAllMocks(); });

describe('the question', () => {
  it('says what is true for this account, and that the bank is not touched', async () => {
    await show();
    await press('Delete account');
    expect(asked()).toBeOnTheScreen();
    expect(view.getByText([
      'Nothing changes at your bank.',
      'Its 3 transactions leave your totals, budgets and reports, for past months too.',
      'Its ₹100.00 is no longer counted in your net worth here.',
      'Its statement stays in Statement History for 7 days, to download.',
      'Any refunds or card payments matched with your other accounts lose that match.',
      "This can't be undone.",
    ].join('\n\n'))).toBeOnTheScreen();
    expect(remove).not.toHaveBeenCalled();
  });
  it('has nothing in between for an empty account', async () => {
    await show({ ...salary, ...notKnown, transactionsCount: 0, statementsCount: 0 });
    await press('Delete account');
    expect(view.getByText("Nothing changes at your bank.\n\nThis can't be undone.")).toBeOnTheScreen();
  });
  it('says nothing of other accounts when there are none', async () => {
    await show(salary, []);
    await press('Delete account');
    expect(view.queryByText(/your other accounts/)).toBeNull();
    expect(view.getByText(/Its 3 transactions/)).toBeOnTheScreen();
  });
  it('keeps it, and can be asked again', async () => {
    await show();
    await press('Delete account');
    await press('Keep it');
    expect(asked()).toBeNull();
    expect(isOpen()).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    await press('Delete account');
    expect(asked()).toBeOnTheScreen();
  });
  it('is asked once for two quick presses', async () => {
    await show();
    act(() => { const b = buttons('Delete account')[0]; fireEvent.press(b); fireEvent.press(b); });
    await press('Keep it');
    expect(asked()).toBeNull();
  });
});

describe('deleting', () => {
  it('closes the sheet, drops the row at once, says so, and opens nothing', async () => {
    await show();
    const later = new Promise<Account[]>(() => {});
    list.mockReturnValue(later);
    await press('Delete account');
    await confirm();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('a1');
    expect(isOpen()).toBe(false);
    expect(row('a1')).toBeNull();
    expect(row('a2')).toBeOnTheScreen();
    expect(said(DELETED)).toBeOnTheScreen();
    expect(said('This account is no longer here.')).toBeNull();
    expect(onScreen.open).toBeNull();
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
  });
  it('sends one request for two quick presses, and nothing else works until it ends', async () => {
    await show();
    const wait = held();
    await press('Delete account');
    act(() => { const b = buttons('Delete account').slice(-1)[0]; fireEvent.press(b); fireEvent.press(b); });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(buttons('Deleting…')[0]).toBeDisabled();
    expect(buttons('Close')[0]).toBeDisabled();
    faces.mockClear();
    for (const name of ['Edit details', 'Correct the balance', 'Import a statement', '3 transactions', '1 statement', 'Deleting…']) await press(name);
    act(() => view.UNSAFE_getByType(Modal).props.onRequestClose({}));
    expect(faces).not.toHaveBeenCalled();
    expect(mockGo).not.toHaveBeenCalled();
    expect(asked()).toBeNull();
    expect(isOpen()).toBe(true);
    await wait.answer();
    expect(isOpen()).toBe(false);
    expect(said(DELETED)).toBeOnTheScreen();
  });
  it('asks nothing while something is on its way', async () => {
    client = new QueryClient();
    const { result } = renderHook(() => useAccountForm('one', true, jest.fn()));
    let end: () => void = () => {};
    act(() => {
      void result.current.run('x', () => new Promise<void>((done) => { end = done; }), async () => null);
      result.current.ask('First?', undefined, 'Stay', 'Go', jest.fn());
    });
    expect(getCurrentAppAlert()).toBeUndefined();
    await act(async () => end());
    act(() => result.current.ask('Second?', undefined, 'Stay', 'Go', jest.fn()));
    expect(getCurrentAppAlert()?.title).toBe('Second?');
  });
  it('counts one that is already gone as deleted', async () => {
    remove.mockRejectedValue(refusal(404, 'NOT_FOUND', 'Account not found'));
    await show();
    await press('Delete account');
    await confirm();
    expect(isOpen()).toBe(false);
    expect(said(DELETED)).toBeOnTheScreen();
    expect(row('a1')).toBeNull();
  });
  it('says deleted, not gone, when a newer list came before the answer', async () => {
    await show();
    const wait = held();
    await press('Delete account');
    await confirm();
    await act(() => onScreen.refresh());
    await waitFor(() => expect(row('a1')).toBeNull());
    expect(onScreen.gone).toBe(true);
    await wait.answer();
    expect(said(DELETED)).toBeOnTheScreen();
    expect(said('This account is no longer here.')).toBeNull();
    expect(onScreen.gone).toBe(false);
  });
  it.each([
    ['another 404', refusal(404)], ['a refusal', refusal(403)],
  ])('keeps the account and says why after %s, and can be tried again', async (_, error) => {
    list.mockReset();
    await show();
    remove.mockRejectedValueOnce(error);
    await press('Delete account');
    await confirm();
    expect(view.getByText(FAILED)).toBeOnTheScreen();
    expect(isOpen()).toBe(true);
    expect(row('a1')).toBeOnTheScreen();
    expect(said(DELETED)).toBeNull();
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('error');
    expect(reportTransportFailure).toHaveBeenCalledWith(error, 'accounts:delete', expect.anything());
    await press('Delete account');
    await confirm();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(said(DELETED)).toBeOnTheScreen();
  });
  it("gives the server's own reason", async () => {
    await show();
    remove.mockRejectedValue(refusal(409, 'CONFLICT', 'An import is running. Try again in a minute.'));
    await press('Delete account');
    await confirm();
    expect(view.getByText('An import is running. Try again in a minute.')).toBeOnTheScreen();
  });
  it('reads the list again after a lost reply, as it may be deleted all the same', async () => {
    await show();
    list.mockClear();
    remove.mockRejectedValue(new Error('offline'));
    await press('Delete account');
    await confirm();
    await settle();
    expect(list).toHaveBeenCalled();
    expect(row('a1')).toBeNull();
    expect(isOpen()).toBe(false);
    expect(said('This account is no longer here.')).toBeOnTheScreen();
  });
});

describe('the line on the screen', () => {
  it('goes when another account is opened', async () => {
    await show();
    await press('Delete account');
    await confirm();
    act(() => onScreen.choose('a2'));
    expect(said(DELETED)).toBeNull();
  });
  it.each([['deleted', DELETED], ['gone', 'This account is no longer here.']])('is read out on an iPhone once the sheet is away (%s)', async (what, text) => {
    client = new QueryClient();
    jest.useFakeTimers();
    try {
      Platform.OS = 'ios';
      const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
      const first = render(<ScreenNote deleted={null} gone={false} />);
      expect(first.toJSON()).toBeNull();
      first.rerender(<ScreenNote deleted={what === 'deleted' ? 'Salary account' : null} gone={what === 'gone'} />);
      expect(first.getByText(text).props.accessibilityLiveRegion).toBe('polite');
      act(() => { jest.advanceTimersByTime(SHEET_CLOSE_MS - 1); });
      expect(say).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(1); });
      expect(say).toHaveBeenCalledTimes(1);
      expect(say).toHaveBeenCalledWith(text);
      // Another account was opened before it could be said.
      say.mockClear();
      first.rerender(<ScreenNote deleted="Third" gone={false} />);
      first.rerender(<ScreenNote deleted={null} gone={false} />);
      act(() => { jest.advanceTimersByTime(SHEET_CLOSE_MS); });
      expect(say).not.toHaveBeenCalled();
      Platform.OS = 'android';
      say.mockClear();
      first.rerender(<ScreenNote deleted="Other" gone={false} />);
      act(() => { jest.advanceTimersByTime(SHEET_CLOSE_MS); });
      expect(say).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
