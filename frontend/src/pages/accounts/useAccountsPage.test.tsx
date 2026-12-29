import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, dashboardApi, entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { MONEY_FIGURE_KEYS } from '../../lib/invalidateMoneyFigures';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import { aGroup, aStatement } from '../../test/statementData';
import type { Account } from '../../types';
import { WIDE } from '../statementHistory/useStatementPage';
import { useAccountsPage } from './useAccountsPage';

vi.mock('../../api/endpoints', () => ({
  accountsApi: { list: vi.fn() }, dashboardApi: { summary: vi.fn() },
  entitlementsApi: { mine: vi.fn() }, statementImportsApi: { listGroupedByAccount: vi.fn() },
}));

const an = (id: string, accountType: Account['accountType'] = 'SAVINGS') => ({ id, name: id, accountType, balance: 1 } as Account);
const card = an('card', 'CREDIT_CARD');
const [sbi, wallet, shares] = [an('sbi'), an('wallet', 'WALLET'), an('shares', 'INVESTMENT')];

let restore = () => {};
const setWide = (wide: boolean) => { restore(); restore = mockMatchMedia({ [WIDE]: wide }); };

function open(path = '/app/accounts') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><MemoryRouter initialEntries={['/app', path]} initialIndex={1}>{children}</MemoryRouter></QueryClientProvider>
  );
  const seen: (string | null)[] = [];
  return { client, seen, ...renderHook(() => { const page = useAccountsPage(); seen.push(page.chosen?.id ?? null); return { page, at: useLocation(), go: useNavigate() }; }, { wrapper }) };
}
type Hook = ReturnType<typeof open>['result'];
const chosen = (r: Hook) => r.current.page.chosen?.id ?? null;
const ready = (r: Hook) => waitFor(() => expect(r.current.page.status).toBe('ready'));
const serve = (...list: Account[]) => vi.mocked(accountsApi.list).mockResolvedValue(list);
const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 30); }); });

beforeEach(() => {
  setWide(false);
  for (const f of [accountsApi.list, dashboardApi.summary, entitlementsApi.mine, statementImportsApi.listGroupedByAccount]) vi.mocked(f as () => unknown).mockReset();
  serve(card, sbi, shares, wallet);
  vi.mocked(dashboardApi.summary).mockResolvedValue({ netWorth: 7 } as never);
  vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: {} });
  vi.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([aGroup('sbi', 'SBI', [aStatement('s1', '2026-11-01', '2026-11-30')])]);
});
afterEach(() => { restore(); restore = () => {}; });

describe('the data', () => {
  it('lists bank accounts and wallets, then cards, each in the order sent, without investments', async () => {
    const { result } = open();
    expect(result.current.page.status).toBe('loading');
    await ready(result);
    expect(result.current.page.accounts.map((a) => a.id)).toEqual(['sbi', 'wallet', 'card']);
    await waitFor(() => expect(result.current.page.summary?.netWorth).toBe(7));
  });

  it('a list that cannot be loaded has failed, never an empty one, and loads on a retry', async () => {
    vi.mocked(accountsApi.list).mockRejectedValueOnce(new Error('offline'));
    const { result } = open();
    await waitFor(() => expect(result.current.page.status).toBe('failed'));
    act(() => result.current.page.retry());
    await ready(result);
  });

  it('counts the investments it leaves out', async () => {
    const { result } = open();
    await ready(result);
    expect(result.current.page.holdings).toBe(1);
  });

  it('says a net worth may be old when only that could not be refreshed, and reads both again', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.page.summary?.netWorth).toBe(7));
    vi.mocked(dashboardApi.summary).mockRejectedValueOnce(new Error('offline'));
    act(() => result.current.page.refreshAll());
    await waitFor(() => expect(result.current.page.stale).toBe(true));
    act(() => result.current.page.retry());
    await waitFor(() => expect(result.current.page.stale).toBe(false));
  });

  it('keeps what it had when a refresh fails, and says it may be old', async () => {
    const { result } = open();
    await ready(result);
    vi.mocked(accountsApi.list).mockRejectedValue(new Error('offline'));
    act(() => result.current.page.refreshAll());
    await waitFor(() => expect(result.current.page.stale).toBe(true));
    expect(result.current.page.status).toBe('ready');
    expect(result.current.page.accounts).toHaveLength(3);
  });

  it('a failed summary is said, and leaves the list working', async () => {
    vi.mocked(dashboardApi.summary).mockRejectedValue(new Error('500'));
    const { result } = open();
    await waitFor(() => expect(result.current.page.summaryFailed).toBe(true));
    await ready(result);
    expect(result.current.page.summary).toBeUndefined();
  });

  it("gives an account's statements, none when it has none, and null until they have loaded", async () => {
    const { result } = open();
    expect(result.current.page.statementsFor('sbi')).toBeNull();
    await waitFor(() => expect(result.current.page.statementsFor('sbi')?.map((s) => s.id)).toEqual(['s1']));
    expect(result.current.page.statementsFor('wallet')).toEqual([]);
  });

  it('statements that cannot be loaded are not "none"', async () => {
    vi.mocked(statementImportsApi.listGroupedByAccount).mockRejectedValue(new Error('500'));
    const { result } = open();
    await waitFor(() => expect(result.current.page.statementsFailed).toBe(true));
    expect(result.current.page.statementsFor('sbi')).toBeNull();
  });

  it.each<[string | null | Error, string]>([['FREE', 'free'], ['PLUS', 'plus'], ['PREMIUM', 'plus'], [null, 'loading'], [new Error('500'), 'loading']])(
    'plan %s is %s', async (planCode, plan) => {
      if (planCode instanceof Error) vi.mocked(entitlementsApi.mine).mockRejectedValue(planCode);
      else vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode, planName: null, features: {} });
      const { result } = open();
      expect(result.current.page.plan).toBe('loading');
      await settle();
      expect(result.current.page.plan).toBe(plan);
    });

  it('refreshAll reads accounts, statements and every money figure again', async () => {
    const { result, client } = open();
    await ready(result);
    const spy = vi.spyOn(client, 'invalidateQueries');
    act(() => result.current.page.refreshAll());
    const keys = spy.mock.calls.map(([filter]) => filter?.queryKey?.[0]);
    expect(keys).toEqual(expect.arrayContaining(['accounts', 'statement-imports', 'account-coverage', 'goals', 'onboarding',
      'statement-import-groups', 'timeline', 'wrapped', 'transfer-candidates', 'payee-joins', 'advanced-reports-confidence', 'advanced-reports-learning-growth', ...MONEY_FIGURE_KEYS]));
  });
});

describe('the chosen account', () => {
  it('is the one in the address, so a refresh keeps it', async () => {
    const { result } = open('/app/accounts?account=wallet');
    await ready(result);
    expect(chosen(result)).toBe('wallet');
    expect(result.current.page.openedByPerson).toBe(true);
  });

  it.each(['nope', 'shares'])('ignores %s in the address, and says nothing', async (id) => {
    const { result } = open(`/app/accounts?account=${id}`);
    await ready(result);
    await settle();
    expect(chosen(result)).toBeNull();
    expect(result.current.page.gone).toBe(false);
  });

  it('is nothing on a small screen, and the first listed on a wide one, with the address left alone', async () => {
    const small = open();
    await ready(small.result);
    expect(chosen(small.result)).toBeNull();
    setWide(true);
    const wide = open();
    await ready(wide.result);
    expect(chosen(wide.result)).toBe('sbi');
    expect(wide.result.current.page.openedByPerson).toBe(false);
    expect(wide.result.current.at.search).toBe('');
  });

  it('Back closes a drawer, even after switching', async () => {
    const { result } = open();
    await ready(result);
    act(() => result.current.page.choose('wallet'));
    act(() => result.current.page.choose('card'));
    expect(result.current.at.search).toBe('?account=card');
    act(() => { void result.current.go(-1); });
    await waitFor(() => expect(chosen(result)).toBeNull());
    expect(result.current.at.pathname).toBe('/app/accounts');
  });

  it('closing leaves no extra step in the history, and keeps the rest of the address', async () => {
    const { result } = open();
    await ready(result);
    act(() => result.current.page.choose('sbi'));
    act(() => result.current.page.close());
    await waitFor(() => expect(chosen(result)).toBeNull());
    act(() => { void result.current.go(-1); });
    await waitFor(() => expect(result.current.at.pathname).toBe('/app'));
    const linked = open('/app/accounts?account=sbi&from=mail').result;
    await ready(linked);
    act(() => linked.current.page.close());
    await waitFor(() => expect(linked.current.at.search).toBe('?from=mail'));
  });
});

describe('an account that is no longer there', () => {
  it('closes, says so, and is not asked for again', async () => {
    const { result } = open('/app/accounts?account=wallet');
    await ready(result);
    serve(card, sbi);
    act(() => result.current.page.refreshAll());
    await waitFor(() => expect(result.current.page.gone).toBe(true));
    await waitFor(() => expect(result.current.at.search).toBe(''));
    expect(chosen(result)).toBeNull();
    const asked = vi.mocked(accountsApi.list).mock.calls.length;
    await settle();
    expect(vi.mocked(accountsApi.list).mock.calls).toHaveLength(asked);
    act(() => result.current.page.choose('sbi'));
    expect(result.current.page.gone).toBe(false);
    expect(chosen(result)).toBe('sbi');
  });

  it('on a wide screen the first account takes its place, and the message stays', async () => {
    setWide(true);
    const { result } = open('/app/accounts?account=wallet');
    await ready(result);
    serve(card, sbi);
    act(() => result.current.page.refreshAll());
    await waitFor(() => expect(result.current.page.gone).toBe(true));
    await settle();
    expect(chosen(result)).toBe('sbi');
    expect(result.current.page.gone).toBe(true);
    act(() => result.current.page.choose('card'));
    expect(result.current.page.gone).toBe(false);
  });

  it('is not said when another account went', async () => {
    const { result } = open('/app/accounts?account=wallet');
    await ready(result);
    serve(sbi, wallet);
    act(() => result.current.page.refreshAll());
    await waitFor(() => expect(result.current.page.accounts).toHaveLength(2));
    expect(result.current.page.gone).toBe(false);
    expect(chosen(result)).toBe('wallet');
  });

  it('is not said for one deleted here: the next opens, then the one before, then none', async () => {
    const { result } = open('/app/accounts?account=wallet');
    await ready(result);
    for (const [id, next] of [['wallet', 'card'], ['card', 'sbi'], ['sbi', null]] as const) {
      act(() => result.current.page.removed(id));
      await waitFor(() => expect(chosen(result)).toBe(next));
      expect(result.current.page.gone).toBe(false);
    }
    expect(result.current.page.accounts).toEqual([]);
  });

  it('goes straight to the next one after a delete, or the drawer would close and open again', async () => {
    const { result, seen } = open('/app/accounts?account=sbi');
    await ready(result);
    seen.length = 0;
    // Outside act, as when the server's answer arrives: React then draws each change on its own.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      result.current.page.removed('sbi');
      await new Promise((done) => { setTimeout(done, 100); });
    } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
    expect(chosen(result)).toBe('wallet');
    expect(result.current.at.search).toBe('?account=wallet');
    expect(seen).not.toContain(null);
  });
});
