import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { passApi, type PassAnswer } from '../api/endpoints';
import { Button } from '../design-system';
import { trackNavigation } from '../lib/trackNavigation';
import { PassAnswerView } from '../sealed-pass/PassAnswerView';
import { BUTTON_MAIN, PASS_HEADING } from '../sealed-pass/passCopy';

type Waiting = { title: string; text: string; link: string; to: string; destination: string };
const WAITING: Record<Exclude<PassAnswer['state'], 'READY'>, Waiting> = {
  SEALED: {
    title: 'Your question is still sealed', text: 'Save one statement to see the answer. Your pass is kept until then.',
    link: 'Add a statement', to: '/app/import', destination: 'import-statement',
  },
  NO_PASS: {
    title: "You don't have a pass yet", text: 'If a friend sent you one, tap their link again, or enter its code in Refer and earn.',
    link: 'Go to Refer and earn', to: '/app/referrals', destination: 'referrals',
  },
  REMOVED: {
    title: 'This answer is gone', text: 'It came from a statement you have since deleted.',
    link: 'See your transactions', to: '/app/transactions', destination: 'transactions',
  },
};

/** The answer to the question a friend sent, any time after the first statement (from Refer and earn). */
export default function PassAnswerPage() {
  // Never from memory: moving a payment to another category changes the answer.
  const { data, isError, isFetching, refetch } = useQuery({ queryKey: ['pass-answer'], queryFn: () => passApi.answer(), staleTime: 0 });
  if (data?.state === 'READY' && data.answer) return <PassAnswerView data={data} />;
  if (data) {
    const waiting = WAITING[data.state === 'READY' ? 'REMOVED' : data.state];
    return (
      <div className="max-w-md mx-auto">
        <h1 className={PASS_HEADING}>{waiting.title}</h1>
        <p className="text-muted mt-2 mb-5">{waiting.text}</p>
        <Link to={waiting.to} onClick={() => trackNavigation(waiting.destination, 'contextual')} className={BUTTON_MAIN}>{waiting.link}</Link>
      </div>
    );
  }
  if (!isError) return <p className="text-sm text-muted" role="status">Loading…</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">We couldn&apos;t load your answer. Please try again.</p>
      <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>Try again</Button>
    </div>
  );
}
