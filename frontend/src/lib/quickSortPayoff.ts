import type { Relationship } from './relationships';
/**
 * The line shown after a Quick sort answer (spec docs/superpowers/specs/2026-11-15-quick-sort-answer-payoff-design.md).
 * Mirrored in mobile/src/lib/quickSortPayoff.ts.
 */

/** What the server says one answer did. amount and remembered are absent from an older server. */
export type QuickSortAnswerResult = { filed: number; amount?: number; remembered?: boolean };

/**
 * "✓ Food · 3 payments filed (₹2,400). Fynora will remember this for Swiggy." when the answer was
 * saved for the payee; otherwise, or when the server did not say, only "✓ Filed as Food." -- never a
 * promise the server did not make.
 */
export function payoffLine(result: QuickSortAnswerResult, category: string, payee: string,
                           money: (n: number) => string): string {
  if (result.remembered !== true || typeof result.amount !== 'number' || !Number.isFinite(result.amount)) {
    return `✓ Filed as ${category}.`;
  }
  const payments = result.filed === 1 ? 'payment' : 'payments';
  return `✓ ${category} · ${result.filed} ${payments} filed (${money(result.amount)}). `
    + `Fynora will remember this for ${payee}.`;
}

/** What a "Who is X to you?" tag from Quick sort did (QuickSortDto.TagResult). */
export type QuickSortTagResult = {
  filed: number;
  amount: number;
  /** The tag's category; null for a tag that files nothing. */
  categoryName: string | null;
  undoId?: string | null;
  personKey?: string;
  /** The question is done: the tag named a category. */
  answered?: boolean;
  /** The tag the person had before, null for none: Undo puts it back. */
  previousRelationship?: Relationship | null;
};

/**
 * "✓ Sample Cook saved as your Cook. 3 payments filed as Household help (₹1,500)." -- or only the
 * first sentence when nothing was filed (Family, Friend, or every payment already set by hand).
 */
export function tagPayoffLine(result: Pick<QuickSortTagResult, 'filed' | 'amount' | 'categoryName'>, tagLabel: string,
                              payee: string, money: (n: number) => string): string {
  const saved = `✓ ${payee} saved as your ${tagLabel}.`;
  if (!result.categoryName || result.filed <= 0) return saved;
  const payments = result.filed === 1 ? 'payment' : 'payments';
  return `${saved} ${result.filed} ${payments} filed as ${result.categoryName} (${money(result.amount)}).`;
}
