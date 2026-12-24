import type { FlaggedRows } from '../components/verificationFlags';
import type { StagedRow } from '../types';
import type { ImportGateState } from './importGate';
import { isUnconfirmedGuess, isUnderReview, type DuplicateDecision } from './importReview';

/**
 * The Import check step's questions (spec 2026-11-02, Step 2): which rows need the person, and what
 * the pinned Import bar says. Nothing here decides what may be imported -- that stays in
 * canConfirmImport (importGate.ts); importBarMessage only names the reason it already refuses for.
 */

function flaggedSet(flagged: FlaggedRows): Set<number> {
  return new Set([...(flagged.balance ?? []), ...(flagged.description ?? [])]);
}

/**
 * The check step's three lists, each in statement order.
 *
 * `duplicates` is every possible duplicate the person is asked about, answered or not. `toCheck` is
 * the rows the statement checks marked that nobody has yet said look right; a marked possible
 * duplicate joins it once it is said to be a different payment, so no row asks two things at once and
 * a skipped one asks nothing. `ready` is the rest. `asked` is false for a row this import cannot
 * include (outside "only the latest month"), which then sits in `ready` as left out.
 */
export function reviewLists(
  rows: StagedRow[],
  decisions: DuplicateDecision[],
  flagged: FlaggedRows,
  dismissed: ReadonlySet<number>,
  asked: (index: number) => boolean = () => true,
): { duplicates: number[]; toCheck: number[]; ready: number[] } {
  const marked = flaggedSet(flagged);
  const duplicates: number[] = [];
  const toCheck: number[] = [];
  const ready: number[] = [];
  rows.forEach((row, i) => {
    const duplicate = isUnderReview(row) && asked(i);
    if (duplicate) duplicates.push(i);
    if (marked.has(i) && !dismissed.has(i) && asked(i)) {
      if (!duplicate || decisions[i] === 'import') toCheck.push(i);
    } else if (!duplicate) ready.push(i);
  });
  return { duplicates, toCheck, ready };
}

/** Included rows whose category is only a guess ("Needs a look"). */
export function categoryGuessCount(rows: StagedRow[], included: boolean[]): number {
  return rows.filter((row, i) => included[i] && isUnconfirmedGuess(row.categorySource)).length;
}

/** "File into" folds to one line when nothing in its form stands between the person and Import. */
export function fileIntoCollapsed(s: {
  isReimport: boolean;
  accountChoice: 'existing' | 'new';
  selectedAccountId: string;
  amountOwedInvalid: boolean;
  newAccountBankMissing: boolean;
}): boolean {
  if (s.isReimport) return true;
  return s.accountChoice === 'existing' && !!s.selectedAccountId && !s.amountOwedInvalid && !s.newAccountBankMissing;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The pinned button while possible duplicates are open: it takes the person to the next one. */
export function checkDuplicatesLabel(open: number): string {
  return `Check ${plural(open, 'possible duplicate', 'possible duplicates')}`;
}

/** "Both the same, skip" for two, and wording that fits any larger number. */
export function skipAllLabel(open: number): string {
  return `${open === 2 ? 'Both' : 'All'} the same, skip`;
}

/**
 * The pinned bar's line: the first reason Import is refused, in the order canConfirmImport's
 * conditions are listed in the plan, or -- when nothing blocks -- how many marked rows are left to
 * look at. Null when there is nothing to say, or while possible duplicates are open: the button
 * itself says that then (checkDuplicatesLabel).
 */
export function importBarMessage(
  gate: ImportGateState,
  flagsToCheck: number,
): { kind: 'blocked' | 'check'; text: string } | null {
  const blocked = (text: string) => ({ kind: 'blocked' as const, text });
  if (gate.outstanding > 0) return null;
  if (!gate.isReimport && gate.accountChoice === 'existing' && !gate.selectedAccountId) {
    return blocked('Choose an account to import into');
  }
  if (!gate.isReimport && gate.accountChoice === 'new' && gate.newAccountBankMissing) {
    return blocked("Choose the new account's bank to import");
  }
  if (gate.amountOwedInvalid) return blocked('Fix the amount owed to import');
  if (!gate.isReimport && gate.freePlanLimitBlocks) return blocked("This statement is over the Free plan's one-month limit");
  if (gate.includedCount === 0) return blocked('Choose at least one transaction to import');
  if (flagsToCheck > 0) return { kind: 'check', text: `${plural(flagsToCheck, 'row', 'rows')} to check` };
  return null;
}
