import { parts, type FlowPart } from '../../lib/moneyFlow';
import { fmtCurrency } from '../../lib/format';
import type { MoneyFlow } from '../../types';

/** What the hero's bar and list draw, and what each part says. The amounts are the server's. */

const NAMED = 3;

export const flowParts = (flow: MoneyFlow): FlowPart[] => parts(flow, NAMED).filter((p) => p.kind !== 'over');

export const SLOTS = 8;

/** A part's own place in the bar, the same in every month: the categories, the rest, then what was kept. */
export function slotOf(part: FlowPart, index: number): number {
  switch (part.kind) {
    case 'category': return index;
    case 'rest': return 5;
    case 'invested': return 6;
    default: return 7;
  }
}

/** `at least` belongs to the name only where nothing above the part already says it. */
export const partName = (flow: MoneyFlow, part: FlowPart) =>
  part.kind === 'kept' && flow.result === 'KEPT_AT_LEAST' ? 'Kept, at least' : part.name;

/** Neither 0% of something nor 100% while something else is there too. */
export function percent(shown: number, total: number): string {
  const rounded = Math.round((shown / total) * 100);
  if (rounded < 1) return 'less than 1%';
  return rounded === 100 && shown < total ? 'more than 99%' : `${rounded}%`;
}

/** A part's share and what else there is to say about it. */
export function describePart(flow: MoneyFlow, part: FlowPart): { share: string | null; after: string | null; aside: string | null } {
  const { income, expense } = flow.shown;
  let share: string | null = null;
  // Only a settled month knows what came in: with money still to count, a share of it would be too large.
  if (flow.result === 'KEPT' || flow.result === 'EVEN') share = `${percent(part.shown, income)} of what came in`;
  else if (part.kind === 'category' || part.kind === 'rest') share = `${percent(part.shown, expense)} of what you spent`;
  return {
    share,
    after: part.givenBackShown > 0 ? `after ${fmtCurrency(part.givenBackShown)} back` : null,
    aside: part.kind === 'leftOver' ? 'Not your bank balance.'
      : part.kind === 'invested' ? 'Moved into investments this month.' : null,
  };
}
