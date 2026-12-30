import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LEAST_MONTHS, type MonthBar } from '../../lib/accountMonths';
import { longMonth } from '../../lib/statementMonths';
import { money } from '../../lib/statementRows';
import { trackNavigation } from '../../lib/trackNavigation';

/** One bar for each month, from what the statements printed. Pressing a bar gives its figure in words. */
export function BalanceChart({ bars, card, canImport }: { bars: MonthBar[]; card: boolean; canImport: boolean }) {
  const known = bars.filter((b) => b.value !== null);
  const [pressed, setPressed] = useState<string | null>(null);
  if (known.length < LEAST_MONTHS) return null;

  const chosen = bars.find((b) => b.month === pressed) ?? known[known.length - 1];
  const highest = Math.max(1, ...known.map((b) => b.value!));
  const [first, last] = [bars[0].month.slice(0, 4), bars[bars.length - 1].month.slice(0, 4)];
  const nameOf = (b: MonthBar) => longMonth(b.month, first !== last);
  const inWords = (b: MonthBar) => {
    if (b.value !== null) return money(b.value);
    if (b.statement) return 'balance not shown';
    return b.inside ? 'inside a longer statement' : 'no statement';
  };

  return (
    <section className="mt-5">
      <h3 className="text-sm font-semibold text-ink">{card ? 'Total due on each statement' : 'Balance at the end of each statement'}, {first === last ? first : `${first} to ${last}`}</h3>
      <p role="status" className="acct-said">
        {chosen.value !== null && <>Statement ending in {nameOf(chosen)} <b className="font-semibold tabular-nums text-ink">{money(chosen.value)}</b></>}
        {chosen.value === null && chosen.statement && `The statement ending in ${nameOf(chosen)} didn't show this.`}
        {chosen.value === null && !chosen.statement && chosen.inside && `${nameOf(chosen)} is inside a longer statement.`}
        {chosen.value === null && !chosen.statement && !chosen.inside && (
          <>
            <span className="text-warning">No statement ends in {nameOf(chosen)}.</span>{' '}
            {canImport && <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className="dash-link">Import it</Link>}
          </>
        )}
      </p>
      <div className="acct-chart">
        {bars.map((b) => (
          <button key={b.month} type="button" aria-pressed={b === chosen} aria-label={`${nameOf(b)}, ${inWords(b)}`} onClick={() => setPressed(b.month)}>
            {/* An overdrawn month has no height of its own: its figure says it. */}
            <i className={b.value === null ? 'is-missing' : undefined} style={{ height: b.value === null ? '55%' : `${Math.max(4, (b.value / highest) * 82)}%` }} />
            <small aria-hidden="true">{longMonth(b.month)[0]}</small>
          </button>
        ))}
      </div>
    </section>
  );
}
