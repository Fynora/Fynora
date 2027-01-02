import { useCallback, useEffect, useMemo, useRef } from 'react';
import { hashKey, onlineManager, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { transactionsApi, type SummaryFilters, type TransactionFilters } from '../../api/endpoints';
import {
  DEFAULT_LEDGER_FILTERS, differsOnlyInKeyword, getLedgerNextPageParam, ledgerPageRequest, type LedgerPageParam,
} from '../../lib/ledgerDefaults';
import { mergePagesById } from '../../lib/ledgerRows';

/** The payments that match, newest first, twenty at a time. Null filters: not known yet. */
export function useLedgerList(filters: SummaryFilters | null) {
  const queryClient = useQueryClient();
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
  // With no connection a first load waits instead of failing, and the rows of the search before would stay as its answer.
  const stuck = known && query.isPaused && (query.isPending || query.isPlaceholderData);
  // Not asked for yet, the list of everything could still be read from the saved one.
  const data = known && !stuck ? query.data : undefined;
  const rows = useMemo(() => mergePagesById(data?.pages ?? []), [data]);
  const old = known && query.isPlaceholderData;
  // The rows of the search before have a next page too, and it is not this search's.
  const hasMore = known && query.hasNextPage && !old;
  const { refetch, fetchNextPage, isFetchingNextPage } = query;

  // Asking for the next page drops a reading of the list that is on its way, and with it what that would have
  // changed: a payment just deleted stayed listed. So the page waits for the reading to end.
  const which = hashKey(['transactions', asked]);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    shown.current = which;
    return () => { shown.current = null; };
  }, [which]);
  const waiting = useRef<string | null>(null);
  const showMore = useCallback(async () => {
    if (!hasMore || isFetchingNextPage || waiting.current === which) return;
    // As it is now: a reading can have started since this was drawn.
    if (queryClient.getQueryCache().get(which)?.state.fetchStatus !== 'idle') {
      waiting.current = which;
      // With one on its way this asks for nothing, and ends when that does.
      await fetchNextPage({ cancelRefetch: false });
      if (waiting.current === which) waiting.current = null;
      if (shown.current !== which) return;
    }
    await fetchNextPage();
  }, [hasMore, isFetchingNextPage, which, queryClient, fetchNextPage]);

  return {
    rows,
    loading: !known || (query.isPending && !stuck),
    /** The rows are those of the search before. */
    old,
    failed: stuck || (known && query.isError && !data),
    retry: useCallback(() => { void refetch(); }, [refetch]),
    hasMore,
    loadingMore: isFetchingNextPage,
    moreFailed: query.isFetchNextPageError || (hasMore && query.isPaused),
    showMore: useCallback(() => { void showMore(); }, [showMore]),
    /** Waiting for a connection. */
    paused: query.isPaused,
    /** Reads the list again. False when that failed: the rows are then still the ones from before. With no
     *  connection it says so at once, and the reading waits for one. */
    refresh: useCallback(async () => {
      const reading = refetch();
      return onlineManager.isOnline() && !(await reading).isError;
    }, [refetch]),
  };
}
