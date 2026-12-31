import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, dashboardApi, entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { FINANCIAL_QUERY_KEYS } from '../../lib/invalidateFinancialData';
import { aCard, anAccount, aSummary } from '../../test/accountData';
import { aGroup, aStatement } from '../../test/statementData';
import type { Account } from '../../types';
import { useAccountsScreen } from './useAccountsScreen';

jest.mock('../../api/endpoints', () => ({
  accountsApi: { list: jest.fn() }, dashboardApi: { summary: jest.fn() },
  entitlementsApi: { mine: jest.fn() }, statementImportsApi: { listGroupedByAccount: jest.fn() },
}));
const listApi = jest.mocked(accountsApi.list);
const summaryApi = jest.mocked(dashboardApi.summary);
const planApi = jest.mocked(entitlementsApi.mine);
const statementsApi = jest.mocked(statementImportsApi.listGroupedByAccount);

const card = aCard('card', 'Card');
const salary = anAccount('salary', 'Salary');
const wallet = anAccount('wallet', 'Wallet', { accountType: 'WALLET' });
const shares = anAccount('shares', 'Shares', { accountType: 'INVESTMENT' });
const all = [card, salary, shares, wallet];

const plan = (planCode: string | null) => ({ planCode, planName: null, features: {} }) as never;
const down = () => Promise.reject(new Error('down'));
/** An answer that arrives when the test says so. */
function held<T>() {
  let answer: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => { answer = resolve; });
  return { promise, answer };
}
const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 30); }); });

let clients: QueryClient[] = [];
function start(saved?: Account[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  if (saved) client.setQueryData(['accounts'], saved, { updatedAt: 1 });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(() => useAccountsScreen(), { wrapper }) };
}
type Hook = ReturnType<typeof start>['result'];
const openId = (r: Hook) => r.current.open?.id ?? null;
const ids = (r: Hook) => r.current.accounts.map((a) => a.id);
async function started() {
  const s = start();
  await waitFor(() => expect(s.result.current).toMatchObject({ status: 'ready', plan: 'free', summary: { netWorth: 7 } }));
  await waitFor(() => expect(s.result.current.statementsFor('salary')).not.toBeNull());
  return s;
}

beforeEach(() => {
  listApi.mockReset().mockResolvedValue(all);
  summaryApi.mockReset().mockResolvedValue(aSummary({ netWorth: 7 }));
  planApi.mockReset().mockResolvedValue(plan('FREE'));
  statementsApi.mockReset().mockResolvedValue([aGroup('salary', 'Salary', [aStatement('s1', '2026-11-01', '2026-11-30')])]);
});
afterEach(() => {
  onlineManager.setOnline(true);
  clients.forEach((c) => c.clear());
  clients = [];
});

describe('the data', () => {
  it('lists bank accounts and wallets, then cards, and only counts investments', async () => {
    const { result } = start();
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(ids(result)).toEqual(['salary', 'wallet', 'card']);
    expect(result.current.holdings).toBe(1);
  });

  it('is failed, never empty, when the accounts cannot be loaded, and loads on a retry', async () => {
    listApi.mockImplementationOnce(down);
    const { result } = start();
    await waitFor(() => expect(result.current.status).toBe('failed'));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  it('is failed with no connection and nothing saved, not loading for ever', () => {
    onlineManager.setOnline(false);
    const { result } = start();
    expect(result.current).toMatchObject({ status: 'failed', summaryFailed: true, statementsFailed: true, plan: 'loading' });
  });

  it('shows saved accounts with no connection', () => {
    onlineManager.setOnline(false);
    const { result } = start(all);
    expect(result.current).toMatchObject({ status: 'ready', statementsFailed: true });
    expect(ids(result)).toEqual(['salary', 'wallet', 'card']);
  });

  it.each([['accounts', listApi], ['net worth', summaryApi]])('keeps what it had when the %s cannot be refreshed, and says so until a retry', async (_, api) => {
    const { result } = await started();
    expect(result.current.stale).toBe(false);
    (api as jest.Mock).mockImplementationOnce(down);
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(result.current).toMatchObject({ status: 'ready', summaryFailed: false, summary: { netWorth: 7 } });
    expect(ids(result)).toHaveLength(3);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.stale).toBe(false));
  });

  it('a total that cannot be loaded is said, and leaves the list working', async () => {
    summaryApi.mockImplementationOnce(down);
    const { result } = start();
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', summaryFailed: true, stale: false }));
    expect(result.current.summary).toBeUndefined();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current).toMatchObject({ summaryFailed: false, summary: { netWorth: 7 } }));
  });

  it("gives an account's statements, none when it has none, and null until they are known", async () => {
    statementsApi.mockImplementationOnce(down);
    const { result } = start();
    expect(result.current.statementsFor('salary')).toBeNull();
    await waitFor(() => expect(result.current.statementsFailed).toBe(true));
    expect(result.current.statementsFor('salary')).toBeNull();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.statementsFor('salary')?.map((s) => s.id)).toEqual(['s1']));
    expect(result.current.statementsFor('wallet')).toEqual([]);
    expect(result.current.statementsFailed).toBe(false);
  });

  it('a retry reads only what failed', async () => {
    summaryApi.mockImplementationOnce(down);
    const { result } = start();
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', summaryFailed: true, plan: 'free' }));
    await settle();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.summaryFailed).toBe(false));
    expect(listApi).toHaveBeenCalledTimes(1);
    expect(planApi).toHaveBeenCalledTimes(1);
  });

  it('pulling down reads everything on the screen, and shows it is doing so', async () => {
    const { result } = await started();
    const later = held<Account[]>();
    listApi.mockReturnValueOnce(later.promise);
    let done: Promise<void> = Promise.resolve();
    act(() => { done = result.current.refresh(); });
    expect(result.current.refreshing).toBe(true);
    await act(async () => { later.answer(all); await done; });
    expect(result.current.refreshing).toBe(false);
    for (const api of [listApi, summaryApi, planApi, statementsApi]) expect(api).toHaveBeenCalledTimes(2);
  });

  it('refreshAll reads every figure an account can move', async () => {
    const { result, client } = await started();
    const spy = jest.spyOn(client, 'invalidateQueries');
    act(() => result.current.refreshAll());
    expect(spy.mock.calls.map(([f]) => f?.queryKey?.[0])).toEqual([...FINANCIAL_QUERY_KEYS]);
    await settle();
  });
});

describe('the plan', () => {
  it.each<[string | null, string, boolean]>([['FREE', 'free', true], ['PLUS', 'plus', false], ['PREMIUM', 'plus', false], [null, 'loading', false]])(
    'plan %s is %s, and full is %s with three accounts', async (code, name, full) => {
      planApi.mockResolvedValue(plan(code));
      const { result } = start();
      expect(result.current).toMatchObject({ plan: 'loading', full: false });
      await settle();
      expect(result.current).toMatchObject({ status: 'ready', plan: name, full });
    });

  it('a plan that could not be read is not known, so nothing is full', async () => {
    planApi.mockImplementation(down);
    const { result } = start();
    await settle();
    expect(result.current).toMatchObject({ status: 'ready', plan: 'loading', full: false });
  });

  it.each<[string, Account[], boolean]>([['one account', [salary], false], ['two', [salary, card], true], ['one and an investment', [salary, shares], false]])(
    'Free with %s', async (_, list, full) => {
      listApi.mockResolvedValue(list);
      const { result } = start();
      await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', plan: 'free' }));
      expect(result.current.full).toBe(full);
    });

  it('is read again when asked, for Plus bought meanwhile', async () => {
    const { result } = await started();
    planApi.mockResolvedValue(plan('PLUS'));
    act(() => result.current.readPlanAgain());
    await waitFor(() => expect(result.current).toMatchObject({ plan: 'plus', full: false }));
  });
});

describe('the open account', () => {
  it('opens, changes and closes, and shows what a refreshed list says about it', async () => {
    const { result } = await started();
    expect(result.current.open).toBeNull();
    act(() => result.current.choose('wallet'));
    expect(openId(result)).toBe('wallet');
    listApi.mockResolvedValue([salary, { ...wallet, name: 'Renamed' }]);
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.open?.name).toBe('Renamed'));
    act(() => result.current.choose('salary'));
    expect(openId(result)).toBe('salary');
    act(() => result.current.close());
    expect(result.current).toMatchObject({ open: null, gone: false });
  });

  it('closes and says so when it was deleted somewhere else, and opens no other', async () => {
    const { result } = await started();
    act(() => result.current.choose('wallet'));
    listApi.mockResolvedValue([salary, card]);
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current).toMatchObject({ open: null, gone: true }));
    // Back again, for example an undo elsewhere: it does not open by itself.
    listApi.mockResolvedValue(all);
    await act(() => result.current.refresh());
    await waitFor(() => expect(ids(result)).toContain('wallet'));
    expect(result.current.open).toBeNull();
    act(() => result.current.choose('salary'));
    expect(result.current.gone).toBe(false);
    expect(openId(result)).toBe('salary');
  });

  it('says nothing when another account went', async () => {
    const { result } = await started();
    act(() => result.current.choose('wallet'));
    listApi.mockResolvedValue([wallet]);
    await act(() => result.current.refresh());
    await waitFor(() => expect(ids(result)).toEqual(['wallet']));
    expect(openId(result)).toBe('wallet');
    expect(result.current.gone).toBe(false);
  });

  it('stays open when a refresh fails', async () => {
    const { result } = await started();
    act(() => result.current.choose('wallet'));
    listApi.mockImplementation(down);
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(openId(result)).toBe('wallet');
  });

  it('chosen before the list has loaded, it opens once the list has it', async () => {
    const { result } = start();
    act(() => result.current.choose('card'));
    expect(result.current).toMatchObject({ open: null, gone: false });
    await waitFor(() => expect(openId(result)).toBe('card'));
  });

  it('chosen but missing from the loaded list, it says so', async () => {
    const { result } = start();
    act(() => result.current.choose('nope'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', open: null, gone: true }));
  });

  it('chosen but missing from a saved list, it waits for the list being read now', async () => {
    const later = held<Account[]>();
    listApi.mockReturnValueOnce(later.promise);
    const { result } = start([salary]);
    act(() => result.current.choose('wallet'));
    expect(result.current).toMatchObject({ status: 'ready', open: null, gone: false });
    await act(async () => { later.answer(all); });
    await waitFor(() => expect(openId(result)).toBe('wallet'));
  });

  it('does not say an account is gone on the word of a list it could not refresh', async () => {
    listApi.mockImplementationOnce(down);
    const { result } = start([salary]);
    act(() => result.current.choose('wallet'));
    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(result.current).toMatchObject({ open: null, gone: false });
  });

  it('does not call an investment gone: it is kept on its own screen', async () => {
    const { result } = await started();
    act(() => result.current.choose('shares'));
    expect(result.current).toMatchObject({ open: null, gone: false });
  });
});

describe('a change made here', () => {
  it('an account deleted here leaves at once, closes, and is not called gone', async () => {
    const { result } = await started();
    act(() => result.current.choose('wallet'));
    listApi.mockResolvedValue([card, salary, shares]);
    act(() => result.current.removed(wallet));
    expect(result.current).toMatchObject({ open: null, gone: false });
    await waitFor(() => expect(ids(result)).toEqual(['salary', 'card']));
    await settle();
    expect(result.current).toMatchObject({ open: null, gone: false, holdings: 1, deleted: 'Wallet' });
  });

  it('deleting one account leaves another open', async () => {
    const { result } = await started();
    act(() => result.current.choose('salary'));
    listApi.mockResolvedValue([card, salary]);
    act(() => result.current.removed(wallet));
    await settle();
    expect(openId(result)).toBe('salary');
  });

  it('an account added here opens at once, and only once in the list', async () => {
    const { result } = await started();
    const cash = anAccount('cash', 'Cash');
    listApi.mockResolvedValue([...all, cash]);
    act(() => result.current.added(cash));
    await waitFor(() => expect(openId(result)).toBe('cash'));
    // Said twice, before any newer list has come.
    listApi.mockReturnValue(held<Account[]>().promise);
    act(() => result.current.added(cash));
    await settle();
    expect(ids(result)).toEqual(['salary', 'wallet', 'cash', 'card']);
    expect(result.current.gone).toBe(false);
  });

  it.each(['added', 'removed'] as const)('a list asked for before the change does not undo it (%s)', async (what) => {
    const { result, client } = await started();
    const old = held<Account[]>();
    listApi.mockReturnValueOnce(old.promise);
    act(() => { void result.current.refresh(); });
    // In the app the read that follows a change waits a moment first (changeSync.ts), and the old answer can come in then.
    jest.spyOn(client, 'invalidateQueries').mockReturnValue(new Promise(() => {}));
    const cash = anAccount('cash', 'Cash');
    act(() => { if (what === 'added') result.current.added(cash); else result.current.removed(wallet); });
    await act(async () => { old.answer(all); });
    await settle();
    expect(ids(result)).toEqual(what === 'added' ? ['salary', 'wallet', 'cash', 'card'] : ['salary', 'card']);
    expect(openId(result)).toBe(what === 'added' ? 'cash' : null);
    expect(result.current.gone).toBe(false);
  });

  it('a save shows at once, and keeps what the answer to it leaves empty', async () => {
    listApi.mockResolvedValue([card, { ...salary, statementsCount: 4, transactionsCount: 386, lastImportedAt: '2026-12-01T00:00:00Z', aaSyncStale: true }, wallet]);
    const { result } = await started();
    act(() => result.current.choose('salary'));
    listApi.mockReturnValue(held<Account[]>().promise);
    act(() => result.current.saved(anAccount('salary', 'Pay', { balance: 750, balanceSource: 'TYPED', version: 2 })));
    await settle();
    expect(result.current.open).toMatchObject({
      name: 'Pay', balance: 750, balanceSource: 'TYPED', version: 2, statementsCount: 4, transactionsCount: 386, lastImportedAt: '2026-12-01T00:00:00Z', aaSyncStale: true,
    });
    expect(ids(result)).toEqual(['salary', 'wallet', 'card']);
    await waitFor(() => expect(summaryApi).toHaveBeenCalledTimes(2));
  });

  it('a save of an account that has gone does not bring it back', async () => {
    const { result } = await started();
    listApi.mockReturnValue(held<Account[]>().promise);
    act(() => result.current.saved(anAccount('other', 'Other')));
    await settle();
    expect(ids(result)).toEqual(['salary', 'wallet', 'card']);
  });

  it('an account added while the list could not be loaded never becomes the whole list', async () => {
    listApi.mockImplementationOnce(down);
    const { result } = start();
    await waitFor(() => expect(result.current.status).toBe('failed'));
    const cash = anAccount('cash', 'Cash');
    const later = held<Account[]>();
    listApi.mockReturnValueOnce(later.promise);
    act(() => result.current.added(cash));
    expect(result.current.accounts).toEqual([]);
    expect(result.current.status).not.toBe('ready');
    await act(async () => { later.answer([...all, cash]); });
    await waitFor(() => expect(openId(result)).toBe('cash'));
    expect(ids(result)).toHaveLength(4);
  });
});
