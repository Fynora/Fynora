import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountsApi, dashboardApi, entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { useChosenInAddress } from '../../hooks/useChosenInAddress';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import type { Account, StatementSummary } from '../../types';
import { WIDE } from '../statementHistory/useStatementPage';

/** What an account change moves, besides the money figures. */
const CHANGED_WITH_AN_ACCOUNT = [
  'accounts', 'statement-imports', 'statement-import-groups', 'account-coverage', 'statement-import-transactions', 'goals', 'onboarding',
  'timeline', 'wrapped', 'transfer-candidates', 'payee-joins', 'advanced-reports-confidence', 'advanced-reports-learning-growth',
];

/** The accounts, the figures beside them, and which account is open (`?account=<id>`). */
export function useAccountsPage() {
  const queryClient = useQueryClient();
  const invalidateMoneyFigures = useInvalidateMoneyFigures();
  const wide = useMediaQuery(WIDE);
  const address = useChosenInAddress('account', wide);

  const list = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const summary = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const statements = useQuery({ queryKey: ['statement-imports'], queryFn: () => statementImportsApi.listGroupedByAccount() });
  const { data: entitlements } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine() });

  /** As the page lists them: bank accounts and wallets, then cards. Investments have their own page. */
  const accounts = useMemo(() => {
    const all = (list.data ?? []).filter((a) => a.accountType !== 'INVESTMENT');
    return [...all.filter((a) => a.accountType !== 'CREDIT_CARD'), ...all.filter((a) => a.accountType === 'CREDIT_CARD')];
  }, [list.data]);

  const named = accounts.find((a) => a.id === address.inAddress) ?? null;
  /** The last one deleted here, and the one that opened in its place. */
  const [removedHere, setRemovedHere] = useState<{ id: string; instead: string | null } | null>(null);
  // The address names the next one a moment after the list loses this one. Without this the drawer would close and open again.
  const next = removedHere !== null && removedHere.id === address.inAddress ? accounts.find((a) => a.id === removedHere.instead) ?? null : null;
  const chosen = named ?? next ?? (wide ? accounts[0] ?? null : null);

  // The open account can go while the page is open: deleted in another tab, and seen on the next refresh.
  const [last, setLast] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const chosenId = chosen?.id ?? null;
  if (chosenId !== last) {
    setLast(chosenId);
    setGone(last !== null && last !== removedHere?.id && !accounts.some((a) => a.id === last) ? last : null);
  }
  const { inAddress, close: closeAddress } = address;
  useEffect(() => { if (gone !== null && gone === inAddress) closeAddress(); }, [gone, inAddress, closeAddress]);

  /** An account deleted here: the next one opens, or the one before it. The caller then calls refreshAll. */
  function removed(id: string) {
    const place = accounts.findIndex((a) => a.id === id);
    const instead = accounts[place + 1] ?? accounts[place - 1];
    setRemovedHere({ id, instead: instead?.id ?? null });
    queryClient.setQueryData<Account[]>(['accounts'], (now) => now?.filter((a) => a.id !== id));
    if (id !== chosenId) return;
    if (instead) address.choose(instead.id); else address.close();
  }

  /** An account added here: it opens. The caller then calls refreshAll, which puts the figures right. */
  function added(account: Account) {
    queryClient.setQueryData<Account[]>(['accounts'], (now) => (now?.some((a) => a.id === account.id) ? now : [...(now ?? []), account]));
    address.choose(account.id);
  }

  const refreshAll = useCallback(() => {
    invalidateMoneyFigures();
    CHANGED_WITH_AN_ACCOUNT.forEach((key) => { void queryClient.invalidateQueries({ queryKey: [key] }); });
  }, [invalidateMoneyFigures, queryClient]);

  const readPlanAgain = useCallback(() => { void queryClient.invalidateQueries({ queryKey: ['entitlements'] }); }, [queryClient]);

  /** Null until they have loaded, and when they could not be: not the same as having none. */
  const statementsFor = (id: string): StatementSummary[] | null => (
    statements.data ? statements.data.find((g) => g.accountId === id)?.statements ?? [] : null);

  const planCode = entitlements?.planCode;
  return {
    status: list.data ? 'ready' as const : list.isError ? 'failed' as const : 'loading' as const,
    /** The last refresh of the accounts or the figures failed, so what is on screen may be out of date. */
    stale: (list.isError && list.data !== undefined) || (summary.isError && summary.data !== undefined),
    retry: () => { [list, summary].filter((q) => q.isError).forEach((q) => { void q.refetch(); }); },
    accounts, wide,
    /** How many investments there are. They are in the net worth, not in `accounts`. */
    holdings: (list.data ?? []).filter((a) => a.accountType === 'INVESTMENT').length,
    summary: summary.data,
    summaryFailed: summary.isError && !summary.data,
    retrySummary: () => { void summary.refetch(); },
    statementsFor,
    statementsFailed: statements.isError && !statements.data,
    retryStatements: () => { void statements.refetch(); },
    chosen,
    /** False for the account a wide screen opens by itself. */
    openedByPerson: named !== null,
    /** The account that was open is no longer there, and was not deleted here. */
    gone: gone !== null,
    choose: address.choose, close: address.close, added, removed, refreshAll, readPlanAgain,
    /** A plan that is not known, or could not be checked, stays "loading", so no offer is shown. */
    plan: !planCode ? 'loading' as const : planCode === 'FREE' ? 'free' as const : 'plus' as const,
  };
}
