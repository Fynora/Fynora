import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/endpoints';
import { monthLabelLong } from '../../pages/reportSections/reportFormat';
import { GlassPanel } from '../GlassPanel';

/** The same steps and words as the health score, so one 0 to 100 scale never means two things. */
function tier(score: number): { word: string; colour: string } {
  if (score >= 80) return { word: 'Excellent', colour: 'text-success' };
  if (score >= 60) return { word: 'Good', colour: 'text-primary' };
  if (score >= 40) return { word: 'Fair', colour: 'text-warning' };
  return { word: 'Needs attention', colour: 'text-danger' };
}

interface Confidence { score: number; count: number; month: string }

/**
 * How sure Fynora was, on average, about the categories it chose in the newest month with data. Null while it
 * is read, and for a handful of payments, which the server gives no score.
 */
export function useConfidence(): Confidence | null {
  // The same cache entry as the top bar and the dashboard, so this costs no request of its own.
  const { data } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const score = data?.categorizationConfidenceScore;
  if (data == null || score == null || !data.reportingMonth) return null;
  return { score, count: data.categorizationConfidenceTransactionCount, month: data.reportingMonth };
}

export function ConfidenceCard({ id, score, count, month }: Confidence & { id: string }) {
  const { word, colour } = tier(score);
  return (
    <GlassPanel id={id} aria-label="How sure the categories are" className="mb-[18px] max-w-md">
      <h2 className="font-display text-base font-semibold text-ink">How sure the categories are</h2>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-xl font-semibold text-ink">{score}</span>
        <span className="text-sm text-muted">out of 100</span>
        <span className={`ml-auto text-sm font-medium ${colour}`}>{word}</span>
      </div>
      <p className="mt-1 text-sm text-muted">
        {`Based on ${count} automatically categorized transaction${count === 1 ? '' : 's'} in ${monthLabelLong(month)}`}
      </p>
    </GlassPanel>
  );
}
