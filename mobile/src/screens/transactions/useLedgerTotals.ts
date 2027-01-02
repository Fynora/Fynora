import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { transactionsApi, type SummaryFilters, type TransactionSummary } from '../../api/endpoints';
import { barsDates, type LedgerView } from '../../lib/ledgerView';
import { isPausedCold } from '../../lib/refreshingIndicator';
import type { Transaction } from '../../types';

/** One request for the totals of a list. Under the list's own key, so whatever refreshes the payments
 *  (People, Quick sort, an import) refreshes what they add up to as well. */
export const totalsQuery = (by: 'month' | 'day', filters: SummaryFilters) => ({
  queryKey: ['transactions', 'summary', by, filters] as const,
  queryFn: () => transactionsApi.summary(filters, by),
});

const withoutDates = (filters: unknown) => JSON.stringify({ ...(filters as SummaryFilters), dateFrom: undefined, dateTo: undefined });

/**
 * What the listed payments add up to, from the server: the phone adds up nothing itself. `filters` and
 * `rows` are the list's own; `old` says the rows are still those of the search before.
 */
export function useLedgerTotals(view: LedgerView, filters: SummaryFilters | null, rows: Transaction[], old: boolean) {
  const queryClient = useQueryClient();
  const known = { enabled: filters !== null };
  const { by, ...covered } = barsDates(view.period);
  const { dateFrom: _from, dateTo: _to, ...rest } = filters ?? {};
  const { categoryId: _category, ...others } = filters ?? {};

  const figures = useQuery({ ...totalsQuery(by, filters ?? {}), ...known });
  // A day keeps its month's bars.
  const bars = useQuery({ ...totalsQuery(by, { ...rest, ...covered }), ...known });
  const counts = useQuery({ ...totalsQuery(by, others), ...known });
  const everything = useQuery(totalsQuery('month', {}));

  const range = by === 'day' ? covered : { dateFrom: rows[rows.length - 1]?.date, dateTo: rows[0]?.date };
  const askedDays = { ...filters, ...range };
  const days = useQuery({
    ...totalsQuery('day', askedDays),
    enabled: filters !== null && !old && rows.length > 0,
    // While more days load, the days already there keep theirs. Not over a change of filters: those are other sums.
    placeholderData: (before: TransactionSummary | undefined, query) => (
      query && withoutDates(query.queryKey[3]) === withoutDates(askedDays) ? before : undefined),
  });

  // Not asked for yet, they could still be read from another request's answer: with no dates, everyone's totals.
  const ready = (q: { data: TransactionSummary | undefined }) => (filters ? q.data : undefined);

  return {
    /** The totals of the payments in the list. Undefined while they load and when they failed. */
    figures: ready(figures),
    /** The totals the bars are drawn from: the same payments over `barsDates`. */
    bars: ready(bars),
    /** Each category under every other filter that is on. */
    categoryCounts: ready(counts)?.categories,
    /** Every month with payments, newest first. */
    months: useMemo(() => (everything.data?.buckets ?? []).map((b) => b.period).sort().reverse(), [everything.data]),
    /** How many payments there are at all, whatever is shown. */
    everyPayment: everything.data?.count,
    dayTotals: useMemo(() => new Map((filters ? days.data : undefined)?.buckets.map((b) => [b.period, b])), [days.data, filters]),
    failed: filters !== null && [figures, bars].some((q) => (q.isError && !q.data) || isPausedCold(q)),
    retry: () => { for (const q of [figures, bars, counts, everything]) if (q.isError) void q.refetch(); },
    /** Reads all of them again, with the list. Through the client: several of these can be one request. False when
     *  one failed: what is shown is then from before. */
    refresh: async () => {
      const shown = { queryKey: ['transactions', 'summary'], type: 'active' } as const;
      await queryClient.refetchQueries(shown);
      return queryClient.getQueryCache().findAll(shown).every((q) => q.state.status !== 'error');
    },
  };
}
export type LedgerTotals = ReturnType<typeof useLedgerTotals>;
