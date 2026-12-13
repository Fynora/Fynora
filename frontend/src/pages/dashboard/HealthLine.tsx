import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { trackNavigation } from '../../lib/trackNavigation';
import type { DashboardSummary } from '../../types';
import { SectionCard } from './SectionCard';

/** The server names the overall score; the same 80 / 60 / 40 steps name each part. */
function scoreLabel(score: number): string {
  if (score >= 80) return 'Excellent';
  if (score >= 60) return 'Good';
  if (score >= 40) return 'Fair';
  return 'Needs Attention';
}
const COLOR: Record<string, string> = { Excellent: 'text-success', Good: 'text-success', Fair: 'text-warning' };
const labelColor = (label: string) => COLOR[label] ?? 'text-danger';

/**
 * What to do about one part. Fixed words for each part, never generated. 80 is where the server stops
 * counting a part as an opportunity, so nobody is told to do what their score shows they have done.
 */
function suggestion(part: string, score: number): string {
  const good = score >= 80;
  switch (part) {
    case 'Savings Rate':
      return good ? "You're saving well. Keep it up." : 'Aim to save at least 24% of your income each month.';
    case 'Debt Score':
      // Someone with no cards at all scores 100 here, so this does not mention card use.
      return good ? "You're managing debt well." : 'Pay down credit card balances to bring utilization under 20%.';
    case 'Emergency Fund':
      return good ? 'You have a solid safety net.' : 'Build your emergency fund toward 4-5 months of expenses.';
    case 'Spend Consistency':
      return good ? 'Your spending has been consistent.' : 'Try to keep monthly spending within about 20% of your average.';
    case 'Cash Flow Stability':
      return good ? 'Your cash flow has been stable.' : 'Work toward income meeting or exceeding expenses most months.';
    default:
      return '';
  }
}

/** The last score is the last one recorded, which can be older than last month, so no month is named. */
function change(delta: number): string {
  if (delta === 0) return 'the same as your last score';
  return `${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)} since your last score`;
}

/** Financial health in one line, opening into all five parts in place. */
export function HealthLine({ summary: s }: { summary: DashboardSummary }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  if (!s.healthScoreAvailable || s.healthScore === null) {
    return (
      <SectionCard title="Financial health">
        <div className="py-4">
          <p className="text-sm text-ink">Import more transactions to see your score.</p>
          <p className="mt-0.5 text-xs text-muted">{s.healthScoreTransactionCount} of {s.healthScoreMinTransactions} transactions</p>
        </div>
      </SectionCard>
    );
  }
  const label = s.healthLabel ?? scoreLabel(s.healthScore);
  return (
    <SectionCard title="Financial health" aside={
      <button type="button" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((o) => !o)} className="dash-link">
        {open ? 'Hide details' : 'See details'}
      </button>
    }>
      <div className="flex items-center gap-4 py-3">
        <span className="font-display text-[1.75rem] font-semibold tracking-[-0.02em] text-ink tabular-nums">{s.healthScore}</span>
        <span>
          <span className={`block text-sm font-medium ${labelColor(label)}`}>{label}</span>
          {s.healthScoreDeltaVsLastMonth !== null && <span className="block text-xs text-muted">{change(s.healthScoreDeltaVsLastMonth)}</span>}
        </span>
      </div>
      <div id={detailsId} hidden={!open}>
        <ul className="border-t border-ink/[0.07]">
          {Object.entries(s.healthBreakdown).map(([part, score]) => (
            <li key={part} data-testid={`health-factor-${part}`} className="dash-row">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{part}</p>
                <p className="text-xs text-muted">{s.healthBreakdownDetail[part]}{score !== null && ` ${suggestion(part, score)}`}</p>
              </div>
              {score === null
                ? <span className="flex-shrink-0 text-xs text-muted">Not enough data yet</span>
                : (
                  <span className="flex-shrink-0 text-right">
                    <span className="block text-sm font-semibold tabular-nums text-ink">{Math.round(score)}</span>
                    <span className={`block text-xs ${labelColor(scoreLabel(score))}`}>{scoreLabel(score)}</span>
                  </span>
                )}
            </li>
          ))}
        </ul>
        {s.healthTopOpportunityFactor && s.healthTopOpportunityPotentialGain !== null && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
            <p className="text-sm text-ink">
              Your {s.healthTopOpportunityFactor.toLowerCase()} is the biggest opportunity to improve: up to {s.healthTopOpportunityPotentialGain} points.
            </p>
            <Link to="/app/goals" onClick={() => trackNavigation('goals', 'contextual')} className="dash-button">Create goal</Link>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
