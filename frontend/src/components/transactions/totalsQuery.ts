import { transactionsApi, type SummaryFilters } from '../../api/endpoints';

/** One request for the totals of a list. Under the list's own key, so whatever refreshes the payments
 *  (People, Quick sort, an import) refreshes what they add up to as well. */
export const totalsQuery = (by: 'month' | 'day', filters: SummaryFilters) => ({
  queryKey: ['transactions', 'summary', by, filters] as const,
  queryFn: () => transactionsApi.summary(filters, by),
});
