import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { importApi, importJobsApi } from '../../api/endpoints';
import { firstStatement, type FirstStatementCard } from '../../lib/firstStatement';
import { isReviewable, recentImportsRefetchIntervalMs } from '../../lib/importJob';
import { isPausedCold } from '../../lib/refreshingIndicator';

const ASK_AGAIN_MS = 15_000;

/**
 * Where a new customer's own upload is, for the card that stands in for the money flow. Null until it is known.
 * Nothing is asked for a customer who has a statement, or while another tab is open; coming back asks again. A
 * list that cannot be loaded counts as empty: the card then asks for a statement, as it does when there is none, and the
 * list is asked for again.
 * The web app's copy is frontend/src/pages/dashboard/useFirstStatement.ts.
 */
export function useFirstStatement(isNew: boolean, focused: boolean, added: number): FirstStatementCard | null {
  const queryClient = useQueryClient();
  const always = { enabled: isNew && focused, retry: false, staleTime: 0 } as const;
  const jobs = useQuery({
    ...always, queryKey: ['import-jobs-recent'], queryFn: () => importJobsApi.recent(),
    refetchInterval: ({ state }) => (state.status === 'error' ? ASK_AGAIN_MS : recentImportsRefetchIntervalMs(state.data ?? [])),
  });
  const sessions = useQuery({
    ...always, queryKey: ['import-sessions'], queryFn: () => importApi.listSessions(),
    refetchInterval: ({ state }) => (state.status === 'error' ? ASK_AGAIN_MS : false),
  });

  // A statement that finished being read while this tab was open has a review the list does not know yet.
  const known = sessions.data;
  const missing = known ? (jobs.data ?? []).filter((j) => isReviewable(j) && !known.some((s) => s.id === j.importSessionId)).map((j) => j.jobId).join() : '';
  useEffect(() => {
    if (missing) void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
  }, [missing, queryClient]);

  // Only for a first answer: not again after a failure, and not without a connection, when none is on its way.
  const waiting = [jobs, sessions].some((q) => q.isPending && !q.isFetched && !isPausedCold(q));
  if (!isNew || waiting) return null;
  return firstStatement({ jobs: jobs.data ?? [], sessions: known ?? [], now: new Date(), place: 'phone', added });
}
