import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { passApi } from '../api/endpoints';
import { trackNavigation } from '../lib/trackNavigation';
import { PassAnswerView } from './PassAnswerView';
import { BUTTON_PLAIN, questionText } from './passCopy';

/** On the import page: the question still waiting, or, before a first statement, where to type a code.
 *  Nothing for everyone else, and nothing if it cannot be loaded: importing never depends on it. */
export function PassForImport() {
  const { data } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  if (!data) return null;
  const got = data.received;
  if (got && !got.used) {
    return (
      <section className="rounded-xl2 border border-border bg-card p-5" aria-labelledby="sealed-question">
        <h2 id="sealed-question" className="text-sm text-muted">
          Your question {got.senderFirstName ? `from ${got.senderFirstName} ` : ''}is still sealed
        </h2>
        <p className="font-display text-lg font-bold text-ink mt-0.5">{questionText(got.question)}</p>
        <p className="text-sm text-muted mt-1">
          Save one statement to see the answer. Your {got.friendDays} days of Plus start then. If a person needs to check your
          statement, which can take up to 48 hours, your pass is kept.
        </p>
      </section>
    );
  }
  if (!data.enabled || got || data.blockedReason !== 'STATEMENT') return null;
  return (
    <p className="text-sm">
      <Link to="/app/referrals" onClick={() => trackNavigation('referrals', 'contextual')}
        className="inline-flex min-h-[2.75rem] items-center font-semibold text-primary underline underline-offset-4">Have a pass from a friend?</Link>
    </p>
  );
}

/**
 * After a statement is saved: the answer first, when it came from this statement (`saved`, the ids just
 * made), with the usual result a tap away. Everything that is not a ready answer, a failure included,
 * shows the usual result, and a slow one never hides it.
 *
 * Not decided by whether the pass is used: saving is what uses it, so after a long review the server
 * already says it is.
 */
export function AnswerFirst({ saved, children }: { saved: string[]; children: ReactNode }) {
  const queryClient = useQueryClient();
  const passes = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const came = !!passes.data?.received;
  const answer = useQuery({ queryKey: ['pass-answer', ...saved], queryFn: () => passApi.answer(), enabled: came, gcTime: 0 });
  const [details, setDetails] = useState(false);
  const ready = answer.data?.state === 'READY' && answer.data.answer !== null
    && answer.data.statementImportIds.some((id) => saved.includes(id));

  useEffect(() => {
    // The pass is used now, and Plus has started.
    if (!ready) return;
    void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
    void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
    void queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
  }, [ready, queryClient]);

  const showDetails = <button type="button" className={BUTTON_PLAIN} onClick={() => setDetails(true)}>See import details</button>;
  if (details) return <>{children}</>;
  if (passes.isPending || (came && answer.isPending)) {
    return (
      <div className="max-w-md mx-auto space-y-3">
        <p className="text-sm text-muted" role="status">Loading…</p>
        {showDetails}
      </div>
    );
  }
  return ready ? <PassAnswerView data={answer.data!} details={showDetails} /> : <>{children}</>;
}
