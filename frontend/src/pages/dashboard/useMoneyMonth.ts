import { useCallback, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { dashboardApi, reportsApi, transactionsApi } from '../../api/endpoints';
import type { CategoryMover, MoneyFlow, Transaction } from '../../types';
import { lastDayOf } from '../reportSections/reportFormat';

/** `stale` is older figures with a refresh that failed; `failed` is nothing to show at all. */
export type LoadStatus = 'loading' | 'ready' | 'failed' | 'stale';

const MONTH_ROWS = 6;

/** A request held back because the browser is offline counts as failed: otherwise it loads for ever. */
function statusOf(query: UseQueryResult<unknown>): LoadStatus {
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
  /** When the figures on screen were loaded. */
  savedAt: number | null;
  /** The first figures of this visit to the page: they may fill and count up. */
  firstLoad: boolean;
  transactions: { rows: Transaction[] | undefined; status: LoadStatus; retry: () => void };
  retry: () => void;
}

/**
 * The dashboard's chosen month. Each month is its own cached query and nothing carries over from one to the
 * next, so a late answer cannot replace the chosen month and old figures never stand under a new title.
 *
 * @param start the month to open on, when it is inside the history
 */
export function useMoneyMonth(start?: string | null): MoneyMonth {
  const [chosen, setChosen] = useState(start ?? null);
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
      dateFrom: `${month}-01`, dateTo: lastDayOf(month as string), page: 0, size: MONTH_ROWS, sortField: 'date', sortDir: 'desc',
    }).then((page) => page.content),
    enabled: month !== null,
  });

  const figures = isReporting ? summary : report;
  const flow = (isReporting ? summary.data?.moneyFlow : report.data?.moneyFlow) ?? null;
  let plain: MoneyMonth['plain'] = null;
  if (!flow && month !== null) {
    if (isReporting && summary.data) plain = { income: summary.data.monthlyIncome, expense: summary.data.monthlyExpense };
    if (!isReporting && report.data) plain = { income: report.data.income, expense: report.data.expense };
  }

  const [hadFigures] = useState(figures.data !== undefined);
  const [changed, setChanged] = useState(false);
  const setMonth = useCallback((next: string) => { setChosen(next); setChanged(true); }, []);

  return {
    months: [...new Set(month ? [...known, month] : known)].sort(),
    month, setMonth, reportingMonth, flow, plain,
    movers: isReporting ? summary.data?.expenseCategoryMovers : report.data?.expenseCategoryMovers,
    status: statusOf(figures),
    savedAt: figures.dataUpdatedAt || null,
    firstLoad: !hadFigures && !changed,
    transactions: { rows: rows.data, status: statusOf(rows), retry: () => void rows.refetch() },
    retry: () => {
      void figures.refetch();
      if (rows.isError) void rows.refetch();
    },
  };
}
