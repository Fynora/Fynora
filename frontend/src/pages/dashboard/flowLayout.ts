import { barTotal, parts, type FlowPart } from '../../lib/moneyFlow';
import type { MoneyFlow } from '../../types';
import { rupees } from './rupees';

/** Which parts the hero's bar draws. The amounts are the server's; this only decides what there is room to name. */

const MOST_NAMED = 5;
const NAMED_IN_LIST = 3;
/** A longer name is cut with "…" before it costs the category its place. */
const NAME_LETTERS = 12;

export interface Space {
  /** The bar's width in pixels, or null before it has been measured. */
  width: number | null;
  /** The root text size in pixels, so larger text asks for more room. */
  rem: number;
  /** Below 760 pixels the names sit in a list under the bar and need no room in it. */
  list: boolean;
}

export interface BarPart {
  part: FlowPart;
  /** Whether the name and amount fit under the part. */
  labelled: boolean;
}

/** Measured from the label's own styles (0.79rem Inter over 0.84rem Manrope), a little on the wide side. */
function labelWidth(part: FlowPart, rem: number): number {
  const amount = rupees(part.shown);
  return (Math.max(Math.min(part.name.length, NAME_LETTERS) * 0.45, amount.length * 0.5) + 0.35) * rem;
}

export function barParts(flow: MoneyFlow, { width, rem, list }: Space): BarPart[] {
  const total = barTotal(flow) ?? 0;
  const fits = (part: FlowPart) => list || width === null || (part.shown / total) * width >= labelWidth(part, rem);
  const named = (n: number) => parts(flow, n).filter((p) => p.kind !== 'over');
  const isSpending = (p: FlowPart) => p.kind === 'category' || p.kind === 'rest';

  let drawn = named(list ? NAMED_IN_LIST : MOST_NAMED);
  for (let n = MOST_NAMED - 1; n >= 1 && !list && !drawn.filter(isSpending).every(fits); n--) drawn = named(n);
  // One category on its own is not "the rest": it keeps its name even where the label has no room.
  const spending = drawn.filter(isSpending);
  const two = named(2).filter(isSpending);
  if (spending.length === 2 && spending[1].kind === 'rest' && two.length === 2) drawn = named(2);

  const kept = drawn.filter((p) => p.kind === 'invested' || p.kind === 'leftOver');
  if (kept.length === 2 && !kept.every(fits)) {
    drawn = [...drawn.filter(isSpending),
      { key: 'kept', id: null, name: 'Kept', shown: flow.shown.kept, givenBackShown: 0, kind: 'kept' }];
  }
  return drawn.map((part) => ({ part, labelled: fits(part) }));
}

export const SLOTS = 8;

/** A part's own place in the bar, the same in every month: five categories, the rest, then what was kept. */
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
    after: part.givenBackShown > 0 ? `after ${rupees(part.givenBackShown)} back` : null,
    aside: part.kind === 'leftOver' ? 'Not your bank balance.'
      : part.kind === 'invested' ? 'Moved into investments this month.' : null,
  };
}
