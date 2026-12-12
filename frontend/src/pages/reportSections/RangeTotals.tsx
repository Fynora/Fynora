import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/endpoints';
import { FinoraCard, Skeleton } from '../../design-system';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { rangeCardLabel } from '../../lib/periodCardLabel';
import { longMonthName, statementBehindNote } from '../../lib/statementBehind';
import { trackNavigation } from '../../lib/trackNavigation';
import type { DashboardRangeSummary, DashboardRangeType } from '../../types';
import { fmt } from './reportFormat';

const PRESETS: Record<Exclude<DashboardRangeType, 'CUSTOM'>, number> = {
  LAST_3_MONTHS: 3, LAST_6_MONTHS: 6, LAST_12_MONTHS: 12, LAST_24_MONTHS: 24,
};

/** "Mar 15, 2026". Local midnight: a bare ISO date is read as UTC, the day before anywhere behind it. */
const day = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function comparedWith(s: DashboardRangeSummary): string {
  if (s.rangeType !== 'CUSTOM') return `vs previous ${PRESETS[s.rangeType]} months`;
  // Custom dates are compared with the same number of days just before them, so the label names days.
  return `vs previous ${Math.round((Date.parse(s.endDate) - Date.parse(s.startDate)) / 86_400_000) + 1} days`;
}

function noComparison(s: DashboardRangeSummary): string | null {
  switch (s.comparisonGateReason) {
    case 'NO_TRANSACTION_HISTORY': return "There's no transaction history yet to compare against.";
    case 'PRIOR_PERIOD_BEFORE_HISTORY':
      return "The comparison period reaches back before your account's own history began, so it wouldn't be a fair like-for-like.";
    case 'TOO_FEW_PRIOR_TRANSACTIONS':
      return `The previous period has fewer than ${s.comparisonGateMinTransactions} transactions, too few to compare reliably.`;
    default: return null;
  }
}

/** Why income and net are not compared while expenses are: money in one of the periods is not counted yet. */
function noIncomeComparison(s: DashboardRangeSummary): string | null {
  if (s.incomeDeltaPct !== null || s.netDeltaPct !== null) return null;
  return s.unresolvedInflow > 0 ? "Some money in this period isn't counted yet, so it can't be compared."
    : 'There is no full income figure for the earlier period to compare with.';
}

/** Why there is no savings rate, or null when there is one to show. */
function noRate(s: DashboardRangeSummary): string | null {
  if (s.savingsRateGateReason === 'NO_INCOME') return 'No income counted yet';
  if (s.unresolvedInflow > 0) return "Some money isn't counted yet";
  return s.savingsRatePct == null ? 'Not enough to work out a rate' : null;
}

function Total({ testId, label, value, colour = 'text-ink', children }: {
  testId: string; label: string; value: string; colour?: string; children?: ReactNode;
}) {
  return (
    <div data-testid={testId} className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd>
        <p className={`mt-0.5 truncate text-xl font-semibold tabular-nums ${colour}`}>{value}</p>
        {children}
      </dd>
    </div>
  );
}

/** How a total moved against the period before, or a way to ask why that is not shown. */
function Change({ pct, upIsBad = false, against, why }: { pct: number | null; upIsBad?: boolean; against: string; why: string | null }) {
  const [open, setOpen] = useState(false);
  if (pct !== null) {
    const good = upIsBad ? pct <= 0 : pct >= 0;
    return (
      <p className="mt-1 text-xs text-muted">
        <span className={`font-semibold ${good ? 'text-success' : 'text-danger'}`}>{pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}%</span>{' '}
        <span>{against}</span>
      </p>
    );
  }
  return (
    <div className="mt-1 text-xs text-muted">
      <span>— {against}</span>
      {why && (
        <button
          type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
          className="ml-1.5 px-1 py-1 -my-1 text-primary underline underline-offset-2"
        >
          {open ? 'Hide' : 'Why?'}
        </button>
      )}
      {why && open && <p className="mt-1">{why}</p>}
    </div>
  );
}

/**
 * Income, expenses, net and savings rate added up over 3 to 24 months or the user's own dates, free on
 * every plan. It has its own period, apart from the month the rest of Reports is on, and says which.
 */
export function RangeTotals() {
  const [range, setRange] = useState<DashboardRangeType>('LAST_6_MONTHS');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const custom = range === 'CUSTOM';
  const ready = !custom || (start !== '' && end !== '');
  const from = custom ? start : '';
  const to = custom ? end : '';
  const q = useQuery({
    queryKey: ['dashboard-range-summary', range, from, to],
    queryFn: () => dashboardApi.rangeSummary(range, from || undefined, to || undefined),
    enabled: ready,
  });
  const showSkeleton = useDelayedLoading(q.isLoading);
  const s = ready ? q.data : undefined;
  const why = s ? noComparison(s) : null;
  const incomeWhy = s ? why ?? noIncomeComparison(s) : null;
  const against = s ? comparedWith(s) : '';
  const rateWhy = s ? noRate(s) : null;
  const soFar = s ? statementBehindNote(s.statementBehind, longMonthName(s.endDate)) : null;
  const dateInput = 'rounded-lg border border-border bg-card px-2 py-1.5 text-xs text-ink';

  return (
    <FinoraCard>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Totals over a longer time</h2>
          {s && (
            <p className="text-xs text-muted">
              {s.rangeType === 'CUSTOM' ? `${day(s.startDate)} – ${day(s.endDate)}` : rangeCardLabel(s.startDate, s.endDate)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={range} onChange={(e) => setRange(e.target.value as DashboardRangeType)} aria-label="Period for these totals"
            className={dateInput}
          >
            {Object.entries(PRESETS).map(([value, months]) => <option key={value} value={value}>Last {months} months</option>)}
            <option value="CUSTOM">Custom dates</option>
          </select>
          {custom && (
            <>
              <input type="date" aria-label="Start date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} className={dateInput} />
              <span className="text-xs text-muted">to</span>
              <input type="date" aria-label="End date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} className={dateInput} />
            </>
          )}
        </div>
      </div>

      {!ready ? (
        <p className="text-sm text-muted">Pick a start and an end date to see these totals.</p>
      ) : s ? (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
            <Total testId="range-income" label="Income" value={fmt(s.incomeTotal)} colour="text-success">
              <Change pct={s.incomeDeltaPct} against={against} why={incomeWhy} />
            </Total>
            <Total testId="range-expense" label="Expenses" value={fmt(s.expenseTotal)} colour="text-danger">
              <Change pct={s.expenseDeltaPct} upIsBad against={against} why={why} />
            </Total>
            <Total testId="range-net" label="Net savings" value={fmt(s.netSavingsTotal)}>
              <Change pct={s.netDeltaPct} against={against} why={incomeWhy} />
            </Total>
            <Total testId="range-rate" label="Savings rate" value={rateWhy || s.savingsRatePct == null ? '—' : `${Math.round(s.savingsRatePct)}%`}>
              {rateWhy && <p className="mt-1 text-xs text-muted">{rateWhy}</p>}
            </Total>
          </dl>
          {s.unresolvedInflow > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 text-sm text-muted">
              <span>{fmt(s.unresolvedInflow)} {s.incomeTotal > 0 ? 'more ' : ''}came in and isn't counted yet.</span>
              <Link
                to={`/app/money-review?start=${s.startDate}&end=${s.endDate}`} onClick={() => trackNavigation('money-review', 'contextual')}
                className="inline-flex min-h-[44px] items-center font-medium text-primary"
              >
                Tell us what it is
              </Link>
            </div>
          )}
          {soFar && <p className="mt-3 text-xs text-muted">{soFar}</p>}
        </>
      ) : q.isError ? (
        <p className="text-sm text-muted">
          {(q.error as { response?: { data?: { message?: string } } }).response?.data?.message
            ?? "Couldn't load these totals. Please try again later."}
        </p>
      ) : (
        <Skeleton.Region label="Loading totals">
          <div className="grid min-h-[72px] grid-cols-2 gap-4 lg:grid-cols-4">
            {showSkeleton && [0, 1, 2, 3].map((i) => <Skeleton.Block key={i} className="h-16 w-full" />)}
          </div>
        </Skeleton.Region>
      )}
    </FinoraCard>
  );
}
