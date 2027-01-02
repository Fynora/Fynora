import type { TransactionSummary } from '../../api/endpoints';
import { barsDates, type LedgerView } from '../../lib/ledgerView';
import { barsOf, type Bar } from '../../lib/summaryBars';

export interface Chart {
  by: 'month' | 'day';
  /** Whether spending, and money received, are shown at all. */
  out: boolean;
  into: boolean;
  bars: Bar[];
  /** There are older months than the bars show. */
  more: boolean;
}

/** What the dark card draws, for the card and for the words that explain it. */
export function chartOf(view: LedgerView, covered: TransactionSummary | undefined): Chart {
  const { by, ...range } = barsDates(view.period);
  const [out, into] = [view.type !== 'INCOME', view.type !== 'EXPENSE'];
  const { bars, more } = covered ? barsOf(covered, by, range, out ? 'spending' : 'received') : { bars: [], more: false };
  return { by, out, into, bars, more };
}
