import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountsApi, dashboardApi, entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { FREE_ACCOUNT_LIMIT } from '../../lib/billingStatus';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import type { Account, StatementSummary } from '../../types';

const PULLED = ['accounts', 'dashboard-summary', 'statement-imports', 'account-coverage', 'entitlements'];

/** Nothing to show, and nothing coming: with no connection a first load waits instead of failing. */
const notLoaded = (q: { data: unknown; isError: boolean; fetchStatus: string }) => q.data === undefined && (q.isError || q.fetchStatus === 'paused');

/** The accounts, the figures beside them, and which account is open. */
export function useAccountsScreen() {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const summary = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const statements = useQuery({ queryKey: ['statement-imports'], queryFn: () => statementImportsApi.listGroupedByAccount() });
  const entitlements = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine(), staleTime: 60_000 });

  /** Bank accounts and wallets, then cards. Investments have their own screen. */
  const accounts = useMemo(() => {
    const shown = (list.data ?? []).filter((a) => a.accountType !== 'INVESTMENT');
    return [...shown.filter((a) => a.accountType !== 'CREDIT_CARD'), ...shown.filter((a) => a.accountType === 'CREDIT_CARD')];
  }, [list.data]);

  /** By id: the list can be read again under it. `seen` once the list has had it. */
  const [opened, setOpened] = useState<{ id: string; seen: boolean } | null>(null);
  const [gone, setGone] = useState(false);
  const [deleted, setDeleted] = useState<string | null>(null);
  const open = opened ? accounts.find((a) => a.id === opened.id) ?? null : null;
  if (opened && open && !opened.seen) setOpened({ id: opened.id, seen: true });
  // One the list never had may be newer than a saved list, so a list that is up to date decides.
  if (opened && !open && list.data && (opened.seen || (list.isSuccess && list.fetchStatus === 'idle'))) {
    setOpened(null);
    // An investment is not listed here, but it is not gone.
    setGone(!list.data.some((a) => a.id === opened.id));
  }

  const choose = useCallback((id: string) => { setGone(false); setDeleted(null); setOpened({ id, seen: false }); }, []);
  const close = useCallback(() => setOpened(null), []);
  /** Every list and figure an account can move. */
  const refreshAll = useCallback(() => invalidateFinancialData(queryClient), [queryClient]);

  /** Changes the list now and reads everything again. A read already on its way would undo the change, so it is dropped. */
  function changeList(change: (now: Account[]) => Account[]) {
    // A list that has not loaded stays that way: one account must not look like all of them.
    queryClient.setQueryData<Account[]>(['accounts'], (now) => now && change(now));
    void queryClient.cancelQueries({ queryKey: ['accounts'] });
    refreshAll();
  }
  /** An account added here. It opens, unless the person has left the form it was added in. */
  function added(account: Account, opens = true) {
    changeList((now) => (now.some((a) => a.id === account.id) ? now : [...now, account]));
    if (opens) choose(account.id);
  }
  /** An account changed here. The answer to a save does not say how much was imported into it, so that stays as it was. */
  function saved(account: Account) {
    changeList((now) => now.map((a) => (a.id !== account.id ? a : {
      ...a, ...account,
      statementsCount: a.statementsCount, transactionsCount: a.transactionsCount, aaSyncStale: a.aaSyncStale,
      lastImportedAt: a.lastImportedAt, lastStatementPeriodStart: a.lastStatementPeriodStart, lastStatementPeriodEnd: a.lastStatementPeriodEnd,
    })));
  }
  /** An account deleted here. If it was open it closes, and no other opens in its place. */
  function removed({ id, name }: Pick<Account, 'id' | 'name'>) {
    setGone(false);
    setDeleted(name);
    setOpened((now) => (now?.id === id ? null : now));
    changeList((now) => now.filter((a) => a.id !== id));
  }

  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all(PULLED.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    } finally {
      setRefreshing(false);
    }
  }, [queryClient]);
  const readPlanAgain = useCallback(() => { void queryClient.invalidateQueries({ queryKey: ['entitlements'] }); }, [queryClient]);

  const planCode = entitlements.data?.planCode;
  /** A plan that is not known, or could not be read, stays "loading", so no offer is shown and the server decides. */
  const plan = !planCode ? 'loading' as const : planCode === 'FREE' ? 'free' as const : 'plus' as const;

  return {
    status: list.data ? 'ready' as const : notLoaded(list) ? 'failed' as const : 'loading' as const,
    /** The last try to read the accounts or the net worth failed, so what is shown may be out of date. */
    stale: [list, summary].some((q) => q.isError && q.data !== undefined),
    /** Reads again whatever could not be read. */
    retry: () => { [list, summary, statements, entitlements].filter((q) => q.isError).forEach((q) => { void q.refetch(); }); },
    refreshing,
    refresh,
    accounts,
    /** How many investments there are. They are in the net worth, not in `accounts`. */
    holdings: (list.data ?? []).filter((a) => a.accountType === 'INVESTMENT').length,
    summary: summary.data,
    summaryFailed: notLoaded(summary),
    /** Null until they are known: not the same as having none. */
    statementsFor: (id: string): StatementSummary[] | null => (
      statements.data ? statements.data.find((g) => g.accountId === id)?.statements ?? [] : null),
    statementsFailed: notLoaded(statements),
    plan,
    /** Free, with every place used. */
    full: plan === 'free' && accounts.length >= FREE_ACCOUNT_LIMIT,
    readPlanAgain,
    open,
    choose,
    close,
    /** The account that was open, or asked for, is no longer there, and was not deleted here. */
    gone,
    /** The name of the account that was deleted here last, until another is opened. */
    deleted,
    added,
    saved,
    removed,
    refreshAll,
  };
}
export type AccountsScreenState = ReturnType<typeof useAccountsScreen>;
