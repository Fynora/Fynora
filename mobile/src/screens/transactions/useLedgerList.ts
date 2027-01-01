import { useCallback, useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { transactionsApi, type SummaryFilters, type TransactionFilters } from '../../api/endpoints';
import {
  DEFAULT_LEDGER_FILTERS, differsOnlyInKeyword, getLedgerNextPageParam, ledgerPageRequest, type LedgerPageParam,
} from '../../lib/ledgerDefaults';
import { mergePagesById } from '../../lib/ledgerRows';

/** The payments that match, newest first, twenty at a time. Null filters: not known yet. */
export function useLedgerList(filters: SummaryFilters | null) {
  const known = filters !== null;
  const asked: TransactionFilters = { ...DEFAULT_LEDGER_FILTERS, ...filters };
  const query = useInfiniteQuery({
    // Home warms this key, and the phone saves it for the next start: see lib/ledgerDefaults.ts.
    queryKey: ['transactions', asked],
    queryFn: ({ pageParam }) => transactionsApi.search({ ...asked, ...ledgerPageRequest(pageParam) }),
    enabled: known,
    initialPageParam: 0 as LedgerPageParam,
    getNextPageParam: getLedgerNextPageParam,
    // Building every row again each time typing paused stalled a slow phone, so the rows stay while only the
    // search changes. Not an empty list: "nothing found" would stand in for a search that is still running.
    placeholderData: (before, beforeQuery) => {
      const had = before?.pages.some((page) => page.content.length > 0);
      const filtersBefore = beforeQuery?.queryKey[1] as TransactionFilters | undefined;
      return had && filtersBefore && differsOnlyInKeyword(filtersBefore, asked) ? before : undefined;
    },
  });
  // Not asked for yet, the list of everything could still be read from the saved one.
  const data = known ? query.data : undefined;
  const rows = useMemo(() => mergePagesById(data?.pages ?? []), [data]);
  const old = known && query.isPlaceholderData;
  // The rows of the search before have a next page too, and it is not this search's.
  const hasMore = known && query.hasNextPage && !old;
  const { refetch, fetchNextPage, isFetchingNextPage } = query;

  return {
    rows,
    loading: !known || query.isPending,
    /** The rows are those of the search before. */
    old,
    failed: known && query.isError && !data,
    retry: useCallback(() => { void refetch(); }, [refetch]),
    hasMore,
    loadingMore: isFetchingNextPage,
    moreFailed: query.isFetchNextPageError,
    showMore: useCallback(() => { if (hasMore && !isFetchingNextPage) void fetchNextPage(); }, [hasMore, isFetchingNextPage, fetchNextPage]),
    refreshing: known && query.isFetching && !isFetchingNextPage,
    /** Reads the list again. False when that failed: the rows are then still the ones from before. */
    refresh: useCallback(async () => !(await refetch()).isError, [refetch]),
  };
}
