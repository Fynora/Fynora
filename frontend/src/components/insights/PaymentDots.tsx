import type { InsightsAmount } from '../../api/endpoints';
import { rupees } from '../../lib/people';

/** More dots than this say nothing a number does not say better. */
export const MOST_DOTS = 20;

const times = (n: number) => (n === 1 ? 'once' : `${n} times`);

/** Whether any row draws dots, so "One dot is one payment" is said only then. */
export const hasDots = (rows: InsightsAmount[]) => rows.some((r) => r.count != null && r.count <= MOST_DOTS);

/** Small payments by payee, one dot for each payment. A screen reader gets a sentence instead of dots. */
export function PaymentDots({ rows }: { rows: InsightsAmount[] }) {
  return (
    <ul>
      {rows.map((row, i) => (
        <li key={`${row.name}|${i}`} className="dot-row">
          <span className="sr-only">
            {`${row.name}, ${row.count === null ? '' : `${row.count} payment${row.count === 1 ? '' : 's'}, `}${rupees(row.amount)}`}
          </span>
          <span aria-hidden="true" className="dot-name">
            <span className="font-medium">{row.name}</span>
            {row.count !== null && <span className="dot-times">{times(row.count)}</span>}
          </span>
          <span aria-hidden="true" className="dot-dots" data-testid="dots">
            {row.count !== null && row.count <= MOST_DOTS && Array.from({ length: row.count }, (_, d) => <i key={d} />)}
          </span>
          <span aria-hidden="true" className="dot-amount">{rupees(row.amount)}</span>
        </li>
      ))}
    </ul>
  );
}
