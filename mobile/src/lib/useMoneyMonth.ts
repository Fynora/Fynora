import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi, reportsApi, transactionsApi } from '../api/endpoints';
import type { CategoryMover, MoneyFlow, Transaction } from '../types';
import { monthDateRange } from './format';

/** `stale` is older figures with a refresh that failed; `failed` is nothing to show at all. */
export type LoadStatus = 'loading' | 'ready' | 'failed' | 'stale';

const MONTH_ROWS = 6;

/** A request held back because the phone is offline counts as failed: otherwise it loads for ever. */
function statusOf(query: { data: unknown; isError: boolean; fetchStatus: string }): LoadStatus {
  const failed = query.isError || query.fetchStatus === 'paused';
  if (query.data !== undefined) return failed ? 'stale' : 'ready';
  return failed ? 'failed' : 'loading';
}

export interface MoneyMonth {
  /** Every month that can be chosen, oldest first. */
  months: string[];
  /** The chosen month, or null before the first answer and in an account with no payments. */
  month: string | null;
  setMonth: (month: string) => void;
  /** The newest month with figures: what the page opens on. */
  reportingMonth: string | null;
  flow: MoneyFlow | null;
  /** Income and expenses from a server too old to send a money flow. Null when there is one. */
  plain: { income: number; expense: number } | null;
  /** What changed most since the month before. Undefined from a server that only explains the newest month. */
  movers: CategoryMover[] | undefined;
  status: LoadStatus;
  /** The request for these figures is waiting for a connection. */
  offline: boolean;
  /** When the figures on screen were loaded. */
  savedAt: number | null;
  /** The first month shown since the page opened: it may fill and count up. */
  firstLoad: boolean;
  transactions: { rows: Transaction[] | undefined; status: LoadStatus; retry: () => void };
  retry: () => void;
}

/**
 * The dashboard's chosen month. Each month is its own cached query and nothing carries over from one to the
 * next, so a late answer cannot replace the chosen month and old figures never stand under a new title.
 * The web app's copy is frontend/src/pages/dashboard/useMoneyMonth.ts.
 */
export function useMoneyMonth(): MoneyMonth {
  const [chosen, setChosen] = useState<string | null>(null);
  const summary = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const available = useQuery({ queryKey: ['report-months'], queryFn: () => reportsApi.availableMonths() });

  const reportingMonth = summary.data?.reportingMonth ?? null;
  const known = [...(available.data ?? []), ...(reportingMonth ? [reportingMonth] : [])].sort();
  // Between the ends, not on the list: a quiet month between two others has no payments and still has an answer.
  // Without the list, only the newest month is known, and an earlier one picked in the chart is taken as it is.
  const month = chosen && known.length > 0 && (!available.data || chosen >= known[0]) && chosen <= known[known.length - 1] ? chosen : reportingMonth;
  const isReporting = month === reportingMonth;

  const report = useQuery({
    queryKey: ['report', month],
    queryFn: () => reportsApi.forMonth(month as string),
    enabled: month !== null && !isReporting,
  });
  const rows = useQuery({
    queryKey: ['transactions', 'month', month],
    queryFn: () => transactionsApi.search({
      ...monthDateRange(month as string), page: 0, size: MONTH_ROWS, sortField: 'date', sortDir: 'desc',
    }),
    enabled: month !== null,
  });

  const figures = isReporting ? summary : report;
  const flow = (isReporting ? summary.data?.moneyFlow : report.data?.moneyFlow) ?? null;
  let plain: MoneyMonth['plain'] = null;
  if (!flow && month !== null) {
    if (isReporting && summary.data) plain = { income: summary.data.monthlyIncome, expense: summary.data.monthlyExpense };
    if (!isReporting && report.data) plain = { income: report.data.income, expense: report.data.expense };
  }

  const [changed, setChanged] = useState(false);
  // Choosing the newest month is choosing to stay on the newest: a later statement moves the page on to its month.
  const setMonth = useCallback((next: string) => { setChosen(next === reportingMonth ? null : next); setChanged(true); }, [reportingMonth]);

  return {
    months: [...new Set(month ? [...known, month] : known)].sort(),
    month, setMonth, reportingMonth, flow, plain,
    movers: isReporting ? summary.data?.expenseCategoryMovers : report.data?.expenseCategoryMovers,
    status: statusOf(figures),
    offline: figures.fetchStatus === 'paused',
    savedAt: figures.dataUpdatedAt || null,
    firstLoad: !changed,
    transactions: { rows: rows.data?.content, status: statusOf(rows), retry: () => void rows.refetch() },
    retry: () => {
      void figures.refetch();
      if (rows.isError) void rows.refetch();
    },
  };
}
