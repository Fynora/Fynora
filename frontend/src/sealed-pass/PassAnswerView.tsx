import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { passApi, type PassAnswer, type PassAnswerDetail, type PassQuestion } from '../api/endpoints';
import { AppStoreBadge, PlayBadge } from '../components/GetTheApp';
import { trackNavigation } from '../lib/trackNavigation';
import { BUTTON_MAIN, BUTTON_PLAIN, PASS_HEADING, dayAndMonth, periodText, rupees } from './passCopy';

const LEAD: Record<PassQuestion, string> = {
  SMALL_PAYMENTS: 'Small payments added up to',
  WHERE_IT_WENT: 'Most of the money went to',
  EATING_OUT: 'Eating out cost you',
};
const NOT_CERTAIN: Record<PassQuestion, string> = {
  SMALL_PAYMENTS: 'It has too few small payments to say.',
  WHERE_IT_WENT: 'We could not sort enough of its payments.',
  EATING_OUT: 'We found too few meals and orders to say.',
};
const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;

/** The line under the figure. */
function detail(question: PassQuestion, a: PassAnswerDetail): string {
  const count = a.count ?? 0;
  if (question === 'SMALL_PAYMENTS') return `${many(count, 'payment', 'payments')} under ₹200.`;
  if (question === 'EATING_OUT') return `${many(count, 'order or meal', 'orders and meals')}.`;
  return `${rupees(a.amount ?? 0)} in ${many(count, 'payment', 'payments')}.`;
}

/** What is certain about any statement: the total, how many payments and the largest. */
function totals(a: PassAnswerDetail): string {
  if (a.payments === 0) return 'No payments out in this statement.';
  const largest = a.largest === null ? ''
    : ` The largest was ${rupees(a.largest)}${a.largestOn ? ` on ${dayAndMonth(a.largestOn)}` : ''}.`;
  return `${many(a.payments, 'payment', 'payments')}.${largest}`;
}

function ledgerLink({ from, to, answer }: PassAnswer, onlyCategory: boolean): string {
  const params = new URLSearchParams();
  if (onlyCategory && answer?.categoryId) params.set('categoryId', answer.categoryId);
  if (from && to) { params.set('from', from); params.set('to', to); }
  const query = params.toString();
  return `/app/transactions${query ? `?${query}` : ''}`;
}

/** The opened answer. `details` is the way back to the import's own result, right after saving. */
export function PassAnswerView({ data, details }: { data: PassAnswer; details?: ReactNode }) {
  const { data: mine } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const { question, answer } = data;
  if (!question || !answer) return null;
  const { certain } = answer;
  const share = certain && answer.sharePct !== null ? answer.sharePct : null;
  const period = periodText(data.from, data.to);
  const sender = mine?.received?.senderFirstName;

  return (
    <div className="max-w-md mx-auto">
      <h1 ref={heading} tabIndex={-1} className={PASS_HEADING}>
        {certain ? 'Here is your answer' : "This statement can't answer that well"}
      </h1>
      {!certain && <p className="text-muted mt-2">{NOT_CERTAIN[question]} Here is what we know for certain.</p>}
      <div className="pass-answer mt-5">
        <p>{certain ? LEAD[question] : 'You spent'}</p>
        <p className="pass-answer-figure">
          {!certain ? rupees(answer.totalSpent)
            : question === 'WHERE_IT_WENT' ? answer.categoryName : rupees(answer.amount ?? 0)}
        </p>
        <p>{certain ? detail(question, answer) : totals(answer)}</p>
        {share !== null && (
          <>
            <div className="pass-answer-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(1, share))}%` }} /></div>
            <p>{share < 1 ? 'Less than 1' : Math.round(share)}% of the {rupees(answer.totalSpent)} you spent</p>
          </>
        )}
        <div className="pass-answer-note">
          {period && <p>In this statement, {period}.</p>}
          {certain && <p className="mt-1">Fynora sorts payments by name and can get some wrong.</p>}
        </div>
      </div>
      {data.plusGiven && (data.plusUntil || data.plusWaiting) && (
        <p className="text-sm text-ink mt-4">
          {data.plusWaiting
            ? 'Your free days of Plus start when your current plan ends. Nothing to do now.'
            : `You have Plus until ${dayAndMonth(data.plusUntil)}. Free, from ${sender ? `${sender}'s` : "a friend's"} pass. Nothing to cancel.`}
        </p>
      )}
      <div className="mt-5 space-y-3">
        {certain && answer.categoryId
          ? <Link to={ledgerLink(data, true)} onClick={() => trackNavigation('transactions', 'contextual')} className={BUTTON_MAIN}>See these payments</Link>
          : <Link to={ledgerLink(data, false)} onClick={() => trackNavigation('transactions', 'contextual')} className={BUTTON_MAIN}>See the whole statement</Link>}
        {details}
        <Link to="/app/referrals" onClick={() => trackNavigation('referrals', 'contextual')} className={BUTTON_PLAIN}>Send a question to someone else</Link>
      </div>
      <p className="text-sm text-muted mt-7 mb-2">Prefer the app? Sign in there with the same account.</p>
      <div className="flex flex-wrap items-center gap-2"><AppStoreBadge /><PlayBadge placement="result" /></div>
    </div>
  );
}
