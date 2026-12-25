import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { aiInsightsApi, insightsApi } from '../api/endpoints';
import { ackEntry, isAcked, LOOK_AT_KEY, lookAtRowsFromServer } from './insightsFeed';

/**
 * How many rows are left to look at on Insights for the newest month, for the dot on its tab. The same
 * query keys as the screen, so the two share one request. A row kept for later is not counted. 0 while
 * loading and on any failure: a dot is a promise there is something to see.
 */
export function useInsightsLookAtCount(): number {
  const listQ = useQuery({ queryKey: LOOK_AT_KEY, queryFn: () => aiInsightsApi.lookAt(), retry: false });
  const acksQ = useQuery({
    queryKey: ['insight-acknowledgements'], queryFn: () => insightsApi.acknowledgements(), retry: false,
  });
  return useMemo(() => {
    const acks = new Set((acksQ.data ?? []).map((a) => ackEntry(a.kind, a.itemKey)));
    return lookAtRowsFromServer(listQ.data?.rows ?? []).filter((r) => !r.saved && !isAcked(r, acks)).length;
  }, [listQ.data, acksQ.data]);
}
