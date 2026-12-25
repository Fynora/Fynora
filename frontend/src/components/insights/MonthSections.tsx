import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { InsightsAnswer, InsightsMoneyBack, InsightsSmallPayments } from '../../api/endpoints';
import { monthFrom, monthName } from '../../lib/insightsPage';
import { trackNavigation } from '../../lib/trackNavigation';
import { SectionCard } from '../../pages/dashboard/SectionCard';
import { PaymentDots, hasDots } from './PaymentDots';
import { AI_ANSWER_LABEL, useAiAnswer } from './useAiAnswer';
import type { TrackInsights } from './useInsightsEvents';

/** The shorter sections of the Insights page. Each draws the server's sentences, and nothing when there are none. */

export function StoodOut({ facts }: { facts: string[] }) {
  if (facts.length === 0) return null;
  return (
    <SectionCard title="What stood out">
      <ul>
        {facts.map((fact) => <li key={fact} className="dash-row text-[15px] leading-normal text-ink last:border-b-0">{fact}</li>)}
      </ul>
    </SectionCard>
  );
}

export function SmallPayments({ small }: { small: InsightsSmallPayments | null }) {
  if (!small) return null;
  return (
    <SectionCard title={small.headline}>
      <p className="pb-3 pt-2.5 text-[15px] leading-normal text-muted">
        {small.detail}{hasDots(small.rows) && ' One dot is one payment.'}
      </p>
      <PaymentDots rows={small.rows} />
    </SectionCard>
  );
}

export function MoneyBack({ refunds }: { refunds: InsightsMoneyBack[] }) {
  return refunds.map((r, i) => (
    <SectionCard key={`${r.headline}|${i}`} title={r.headline}>
      <p className="pt-2.5 text-[15px] leading-normal text-ink">{r.dates}</p>
      <p className="pb-1 text-[15px] leading-normal text-muted">{r.effect}</p>
    </SectionCard>
  ));
}

/** Ready questions with ready answers. The first is open, so the card is never only buttons. A tapped answer may
 *  come back in AI's words, and only then says so. */
export function AskMonth({ month, questions, aiAnswers, track }: {
  month: string; questions: InsightsAnswer[]; aiAnswers: boolean; track: TrackInsights;
}) {
  const [picked, setPicked] = useState(0);
  // Fewer questions than before, after the figures were read again.
  const at = Math.min(picked, questions.length - 1);
  const ai = useAiAnswer(month, questions[at], aiAnswers);
  if (questions.length === 0) return null;
  return (
    <SectionCard title={`Ask about ${monthName(month)}`}>
      <div className="flex flex-wrap gap-2 pt-3.5">
        {questions.map((q, i) => (
          <button
            key={q.question} type="button" aria-pressed={i === at} className="ask-pill"
            onClick={() => { track('INSIGHTS_QUESTION_TAPPED'); setPicked(i); ai.ask(q); }}
          >
            {q.question}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="pb-1 pt-4 text-base leading-[1.55] text-ink">{ai.text ?? questions[at].answer}</p>
      {ai.text && <p className="pb-1 pt-1 text-sm text-muted">{AI_ANSWER_LABEL}</p>}
    </SectionCard>
  );
}

/** The first month has nothing to compare with yet. */
export function AddAnotherMonth({ month, today, onImport }: { month: string; today: string; onImport: () => void }) {
  const before = monthName(monthFrom(month, -1), month);
  const after = monthFrom(month, 1);
  // Next month has a statement to add only once it has begun.
  const either = after <= today.slice(0, 7) ? `${before} or ${monthName(after, month)}` : before;
  return (
    <SectionCard title="Add another month to compare">
      <p className="pt-2.5 text-[15px] leading-normal text-muted">{`With ${either} added, this page also shows what changed and why.`}</p>
      <Link
        to="/app/import" onClick={() => { onImport(); trackNavigation('import-statement', 'contextual'); }}
        className="dash-button mb-1 mt-3.5 tap text-ink">Import a statement</Link>
    </SectionCard>
  );
}
