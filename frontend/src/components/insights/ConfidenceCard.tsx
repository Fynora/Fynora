import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/endpoints';
import { FinoraCard, SectionHeader } from '../../design-system';

/** The same steps and words as the health score, so one 0 to 100 scale never means two things. */
function tier(score: number): { word: string; colour: string } {
  if (score >= 80) return { word: 'Excellent', colour: 'text-success' };
  if (score >= 60) return { word: 'Good', colour: 'text-primary' };
  if (score >= 40) return { word: 'Fair', colour: 'text-warning' };
  return { word: 'Needs attention', colour: 'text-danger' };
}

/**
 * How sure Fynora was, on average, about the categories it chose in the newest month with data. The
 * server sends no score for a handful of payments, and then nothing is shown.
 */
export function ConfidenceCard() {
  // The same cache entry as the top bar and the dashboard, so this costs no request of its own.
  const { data } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const score = data?.categorizationConfidenceScore;
  if (data == null || score == null || !data.reportingMonth) return null;
  const { word, colour } = tier(score);
  const count = data.categorizationConfidenceTransactionCount;
  const [y, m] = data.reportingMonth.split('-').map(Number);
  const month = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  return (
    <FinoraCard>
      <div data-testid="confidence-card">
        <SectionHeader title="How sure the categories are" />
        <div className="flex items-baseline gap-2">
          <span className="text-xl font-semibold text-ink">{score}</span>
          <span className="text-xs text-muted">out of 100</span>
          <span className={`ml-auto text-sm font-medium ${colour}`}>{word}</span>
        </div>
        <p className="mt-1 text-xs text-muted">
          {`Based on ${count} automatically categorized transaction${count === 1 ? '' : 's'} in ${month}`}
        </p>
      </div>
    </FinoraCard>
  );
}
