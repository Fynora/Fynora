/**
 * Why income and net are not compared although the period is: money in one of the two periods is not counted
 * yet, and counting it could turn "less" into "more". Null when either has a change to show, and when expenses
 * have none either: then the earlier period simply had nothing in it.
 */
export function incomeNotComparedText(
  s: { incomeDeltaPct: number | null; expenseDeltaPct: number | null; netDeltaPct: number | null; unresolvedInflow: number },
): string | null {
  if (s.incomeDeltaPct !== null || s.netDeltaPct !== null) return null;
  if (isWaiting(s.unresolvedInflow)) return "Some money in this period isn't counted yet, so it can't be compared.";
  return s.expenseDeltaPct !== null ? 'There is no full income figure for the earlier period to compare with.' : null;
}

/** Any money still to be counted, by the rupees shown, as the server decides it (MoneyFlowMath.waiting). */
export const isWaiting = (uncounted: number) => Math.round(uncounted) > 0;
