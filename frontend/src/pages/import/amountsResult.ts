import { isSameDayOrderOnly } from '../../components/verificationFlags';
import type { VerificationFinding, VerificationReport } from '../../types';

export type AmountsResult = 'agrees' | 'agrees-with-notes' | 'look' | 'not-checked' | 'none';

/**
 * The checks that compare the payments themselves with figures printed on the statement, and what each
 * one shows when it agrees. CREDIT_CARD_STATEMENT_TOTALS is not here: it adds up only the statement's own
 * summary, so it says nothing about the payments.
 */
const MONEY_CHECKS: Record<string, string> = {
  STATEMENT_TOTALS: 'The whole statement adds up to the balance printed on it.',
  CREDIT_CARD_FLOW_RECONCILIATION: 'What you spent and paid back agree with the figures printed on your statement.',
  SUMMARY_TOTALS: 'Money in and money out match the totals printed on your statement.',
  BALANCE_CHAIN: 'The payments follow the balances printed beside them.',
};

/** SUMMARY_TOTALS can agree on how many payments there are alone, which proves no amount. */
function provesMoney(f: VerificationFinding): boolean {
  if (f.outcome !== 'VERIFIED' || !(f.rule in MONEY_CHECKS)) return false;
  if (f.rule !== 'SUMMARY_TOTALS') return true;
  const d = f.details as { printedDebitTotal?: number; printedCreditTotal?: number } | null;
  return d?.printedDebitTotal !== undefined && d?.printedCreditTotal !== undefined;
}

const findingsOf = (v: VerificationReport | null) => v?.findings ?? [];
const toLookAt = (f: VerificationFinding) => f.outcome === 'WARNING' || f.outcome === 'FAILED';

/** What is worth reading although the amounts agree. Each is explained under "What we checked". */
export function notesOf(v: VerificationReport | null): string[] {
  if (!v) return [];
  const notes: string[] = [];
  const findings = findingsOf(v).filter(toLookAt);
  if (findings.some(isSameDayOrderOnly)) {
    notes.push("Some payments from the same day are listed in a different order from your bank's. The amounts are right.");
  }
  if (v.textSource === 'OCR' || v.textSource === 'NATIVE_PLUS_OCR') {
    notes.push('We read this statement from pictures of its pages, so a letter or number may be wrong.');
  }
  if (v.headerReconstructionUncertain) notes.push('The column headings were hard to read. Check that the payments look right.');
  const others = findings.filter((f) => !isSameDayOrderOnly(f)).length;
  if (others > 0) notes.push(others === 1 ? 'One other check found something to look at.' : `${others} other checks found something to look at.`);
  return notes;
}

/** What the server's checks say about the amounts. Green ("agrees") is only ever for one that compared money and agreed. */
export function amountsResult(v: VerificationReport | null): AmountsResult {
  const findings = findingsOf(v);
  if (!v || findings.length === 0) return 'none';
  if (v.reliabilityStatus === 'NEEDS_ATTENTION' || findings.some((f) => f.outcome === 'FAILED')) return 'look';
  if (findings.some((f) => f.rule in MONEY_CHECKS && f.outcome === 'WARNING' && !isSameDayOrderOnly(f))) return 'look';

  const status = v.reliabilityStatus ?? null;
  if (status !== null && status !== 'CLEAN' && status !== 'REVIEW_RECOMMENDED') return 'not-checked';
  // The server's own flag: in the bank's order every running balance adds up.
  if (!findings.some(provesMoney) && !findings.some(isSameDayOrderOnly)) return 'not-checked';
  return notesOf(v).length > 0 || status === 'REVIEW_RECOMMENDED' ? 'agrees-with-notes' : 'agrees';
}

/** Which check agreed, in words, the strongest first. */
export function whatAgreed(v: VerificationReport | null): string {
  const proven = new Set(findingsOf(v).filter(provesMoney).map((f) => f.rule));
  return MONEY_CHECKS[Object.keys(MONEY_CHECKS).find((rule) => proven.has(rule)) ?? 'BALANCE_CHAIN'];
}

/** The two closing balances that differ, when that is what failed. */
export function closingBalances(v: VerificationReport | null): { expected: number; printed: number } | null {
  const failed = findingsOf(v).find((f) => f.rule === 'STATEMENT_TOTALS' && toLookAt(f));
  const d = failed?.details as { expectedClosingBalance?: number; closingBalance?: number } | null | undefined;
  return typeof d?.expectedClosingBalance === 'number' && typeof d.closingBalance === 'number'
    ? { expected: d.expectedClosingBalance, printed: d.closingBalance } : null;
}

export const isDamaged = (v: VerificationReport | null) => findingsOf(v).some((f) => f.rule === 'CONTENT_INTEGRITY');
