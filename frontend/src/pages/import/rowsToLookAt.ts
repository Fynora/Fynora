import { flaggedRows, ROW_FLAG_LABEL } from '../../components/verificationFlags';
import type { VerificationReport } from '../../types';

/**
 * The payments the statement's checks name by row number, and why, keyed by their place in the whole
 * statement. The checks print these numbers, so each one must be findable in the list.
 */
export function rowsToLookAt(verification: VerificationReport | null, rowCount: number): Map<number, string[]> {
  const found = new Map<number, string[]>();
  const add = (positions: readonly number[] | null | undefined, label: string) =>
    positions?.forEach((p) => found.set(p, [...(found.get(p) ?? []), label]));

  const flagged = flaggedRows(verification, rowCount);
  add(flagged.balance, ROW_FLAG_LABEL.balance);
  add(flagged.description, ROW_FLAG_LABEL.description);
  add(flagged.sameDayOrder, ROW_FLAG_LABEL.sameDayOrder);

  // Its numbers mean a place in this list only when the server says so, as VerificationPanel reads them.
  const twoWays = verification?.findings?.find((f) => f.rule === 'COLUMN_AMBIGUITY')?.details as
    { rowIndexBasis?: string; ambiguities?: { rowIndex?: number }[] } | null | undefined;
  if (twoWays?.rowIndexBasis === 'ROWS_SHOWN') {
    const positions = (twoWays.ambiguities ?? []).flatMap(({ rowIndex: p }) =>
      (typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < rowCount ? [p] : []));
    add([...new Set(positions)], 'Could be read two ways');
  }
  return found;
}
