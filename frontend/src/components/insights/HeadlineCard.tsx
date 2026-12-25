import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { InsightsPage } from '../../api/endpoints';
import { monthName, monthsList } from '../../lib/insightsPage';
import { rupees } from '../../lib/people';
import { trackNavigation } from '../../lib/trackNavigation';
import { PaymentDots, hasDots } from './PaymentDots';
import { StepBars } from './StepBars';
import type { TrackInsights } from './useInsightsEvents';

/** "3-month" kept on one line: a browser may break a line after its hyphen. */
const unbroken = (sentence: string) => sentence.split(/(\d+-month)/)
  .map((part, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));

/** The month's total and what it was compared with, in the server's own figures. */
function under(page: InsightsPage): string | null {
  const { comparison: c, month, smallPayments } = page;
  if (!month) return null;
  if (page.state === 'FIRST') {
    if (smallPayments) return `${smallPayments.detail} In all, ${rupees(page.total)} went out.`;
    return page.headline.includes(rupees(page.total)) ? null : `In all, ${rupees(page.total)} went out.`;
  }
  if (!c) return null;
  const name = monthName(month);
  const before = c.months.length === 1
    ? `${monthName(c.months[0], month)} was ${rupees(c.average)}.`
    : `${monthsList(c.months, month)} averaged ${rupees(c.average)} a month.`;
  const out = `${rupees(page.total)} went out in ${name}.`;
  if (!c.cardBillsNote) return `${out} ${before}`;
  // The comparison leaves card bills out, so the total and the compared figure can differ.
  const without = Math.round(page.total) === Math.round(c.current) ? '' : ` Without them it was ${rupees(c.current)}.`;
  return `${out} ${c.cardBillsNote}${without} ${before}`;
}

interface Props {
  page: InsightsPage;
  onMonth: (month: string) => void;
  onImport: () => void;
  track: TrackInsights;
}

/** The month in one sentence, its reason, and beside it what moved it. */
export function HeadlineCard({ page, onMonth, onImport, track }: Props) {
  const { state, month, comparison, smallPayments, fullMonth, fullMonthNote } = page;
  const sub = under(page);
  let beside: ReactNode = null;
  if (month && comparison && comparison.steps.length > 0) beside = <StepBars key={month} comparison={comparison} month={month} track={track} />;
  else if (state === 'FIRST' && smallPayments) {
    beside = (
      <div>
        {hasDots(smallPayments.rows) && <p className="pb-2 text-[13px] text-[#B5B2A9]">One dot is one payment</p>}
        <PaymentDots rows={smallPayments.rows} />
      </div>
    );
  }
  return (
    <section aria-labelledby="insights-headline" className="flow-hero headline-card">
      <div className="headline-words">
        <h2 id="insights-headline" className="flow-sentence">{unbroken(page.headlineReason ? `${page.headline} ${page.headlineReason}` : page.headline)}</h2>
        {sub && <p className="mt-3.5 max-w-[34em] text-[15px] leading-[1.55] text-[#B5B2A9]">{sub}</p>}
        {fullMonth && fullMonthNote && (
          <p className="mt-3.5 text-[15px] text-[#B5B2A9]">
            {fullMonthNote}{' '}
            <button type="button" onClick={() => onMonth(fullMonth)} className="flow-link tap text-[#F4F1EC]">
              {`See ${monthName(fullMonth, month ?? fullMonth)}`}
            </button>
          </p>
        )}
        {month === null ? (
          <Link
            to="/app/import" onClick={() => { onImport(); trackNavigation('import-statement', 'contextual'); }}
            className="flow-button mt-5 inline-flex tap items-center">Import a statement</Link>
        ) : state !== 'EMPTY' && (
          <Link
            to={`/app/reports?month=${month}`} onClick={() => trackNavigation('reports', 'contextual')}
            className="flow-link mt-1.5 tap"
          >
            {`See ${monthName(month)} in Reports`}
          </Link>
        )}
      </div>
      {beside && <div className="headline-beside">{beside}</div>}
    </section>
  );
}

/** The card while the page is read, and when it could not be. */
export function HeadlineWaiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (failed) {
    return (
      <section className="flow-hero">
        <p role="alert" className="flow-sentence">We couldn't load your insights.</p>
        <button type="button" onClick={onRetry} className="flow-button mt-5 tap">Try again</button>
      </section>
    );
  }
  return (
    <section className="flow-hero" role="status" aria-label="Loading your insights">
      <span className="flow-wait h-9 w-full max-w-md" />
      <span className="flow-wait mt-3 h-9 w-2/3 max-w-xs" />
      <span className="flow-wait mt-6 h-4 w-full max-w-sm" />
      <span className="flow-wait mt-10 h-24 w-full" />
    </section>
  );
}
