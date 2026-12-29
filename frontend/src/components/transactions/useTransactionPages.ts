import { useMemo } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { transactionsApi, type SummaryFilters } from '../../api/endpoints';

const PAGE = 40;

/**
 * The payments that match, newest first, forty at a time. Each forty continues after the last row held, not
 * from a page number, so a payment added or deleted in between never repeats a row or skips one; a refresh
 * reads the same number of forties again, so the list keeps its length. Null filters: not known yet.
 */
export function useTransactionPages(filters: SummaryFilters | null) {
  const query = useInfiniteQuery({
    queryKey: ['transactions', 'list', filters],
    queryFn: ({ pageParam }) => transactionsApi.search({ ...filters, page: 0, size: PAGE, sortField: 'date', sortDir: 'desc', after: pageParam }),
    initialPageParam: undefined as string | undefined,
    // `totalElements` counts what follows `after`, so there is more when it is over what came back.
    getNextPageParam: (last) => (last.totalElements > last.content.length ? last.content[last.content.length - 1]?.id : undefined),
    enabled: filters !== null,
    placeholderData: keepPreviousData,
  });
  const { data } = query;
  const rows = useMemo(() => data?.pages.flatMap((p) => p.content) ?? [], [data]);
  return {
    rows,
    /** Nothing to show yet, not even the rows of the filters before. */
    loading: query.isPending,
    /** The rows are the ones of the filters before. */
    old: query.isPlaceholderData,
    failed: query.isError && !data,
    retry: () => { void query.refetch(); },
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    moreFailed: query.isFetchNextPageError,
    showMore: () => { void query.fetchNextPage(); },
  };
}
export type TransactionPages = ReturnType<typeof useTransactionPages>;
