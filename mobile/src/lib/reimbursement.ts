import type { SplitPart } from '../api/endpoints';
import { exactRupees } from './shareAmount';

/** People Part 12: where an office reimbursement stands, for the bill's summary. The web has the same in
 *  frontend/src/lib/people.ts. */
export function reimbursementLine(part: SplitPart): string {
  if (part.letGo) return part.paid > 0 ? `Reimbursed ${exactRupees(part.paid)} · rest not reimbursed` : 'Not reimbursed';
  if (part.left <= 0) return `Reimbursed ${exactRupees(part.paid)}`;
  return `Reimbursable · waiting ${exactRupees(part.left)}`;
}
