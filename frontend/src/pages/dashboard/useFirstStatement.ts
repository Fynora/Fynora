import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { importApi, importJobsApi } from '../../api/endpoints';
import { firstStatement, type FirstStatementCard } from '../../lib/firstStatement';
import { isReviewable, recentImportsRefetchIntervalMs } from '../../lib/importJob';

/**
 * Where a new customer's own upload is, for the card that stands in for the money flow. Null until it is known.
 * Nothing is asked for a customer who has a statement. A list that does not load counts as empty: the card then
 * asks for a statement, as it does when there is none.
 */
export function useFirstStatement(isNew: boolean): FirstStatementCard | null {
  const queryClient = useQueryClient();
  // Asked again on every visit: the customer often comes back from Import, where both have just changed.
  const always = { enabled: isNew, retry: false, refetchOnMount: 'always' } as const;
  const jobs = useQuery({
    ...always, queryKey: ['import-jobs-recent'], queryFn: () => importJobsApi.recent(),
    refetchInterval: (query) => recentImportsRefetchIntervalMs(query.state.data ?? []),
  });
  const sessions = useQuery({ ...always, queryKey: ['import-sessions'], queryFn: () => importApi.listSessions() });

  // A statement that finished being read while this page was open has a review the list does not know yet.
  const known = sessions.data;
  const missing = known ? (jobs.data ?? []).filter((j) => isReviewable(j) && !known.some((s) => s.id === j.importSessionId)).map((j) => j.jobId).join() : '';
  useEffect(() => {
    if (missing) void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
  }, [missing, queryClient]);

  if (!isNew || jobs.isPending || sessions.isPending) return null;
  return firstStatement({ jobs: jobs.data ?? [], sessions: known ?? [], now: new Date(), place: 'web' });
}
