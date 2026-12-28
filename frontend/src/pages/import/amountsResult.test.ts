import { describe, expect, it } from 'vitest';
import type { VerificationReport } from '../../types';
import { amountsResult, closingBalances, notesOf, whatAgreed } from './amountsResult';

type F = [rule: string, outcome: string, details?: unknown];
const report = (status: string | null, findings: F[], over: Partial<VerificationReport> = {}) => ({
  findings: findings.map(([rule, outcome, details = {}]) => ({ rule, outcome, details })),
  headerReconstructionUncertain: false, textSource: 'NATIVE', reliabilityStatus: status, ...over,
}) as unknown as VerificationReport;
const TOTALS: F = ['STATEMENT_TOTALS', 'VERIFIED'];
const SAME_DAY: F = ['BALANCE_CHAIN', 'WARNING', { sameDayOrderOnly: true }];

describe('amountsResult', () => {
  it.each<[string, VerificationReport | null, string]>([
    ['no report', null, 'none'],
    ['no findings', report('CLEAN', []), 'none'],
    ['needs attention', report('NEEDS_ATTENTION', [TOTALS]), 'look'],
    ['a failed check', report('CLEAN', [TOTALS, ['ROW_ACCOUNTING', 'FAILED']]), 'look'],
    ['a money warning beside a check that agrees', report('REVIEW_RECOMMENDED', [TOTALS, ['BALANCE_CHAIN', 'WARNING']]), 'look'],
    ['a card whose payments do not match', report('REVIEW_RECOMMENDED', [['CREDIT_CARD_FLOW_RECONCILIATION', 'WARNING']]), 'look'],
    ['clean and checked', report('CLEAN', [TOTALS]), 'agrees'],
    ['clean but no money check', report('CLEAN', [['ROW_ACCOUNTING', 'VERIFIED'], ['STATEMENT_TOTALS', 'NOT_APPLICABLE']]), 'not-checked'],
    ['a card that agrees', report('CLEAN', [['CREDIT_CARD_FLOW_RECONCILIATION', 'VERIFIED']]), 'agrees'],
    ["only the card's own summary adds up", report('CLEAN', [['CREDIT_CARD_STATEMENT_TOTALS', 'VERIFIED']]), 'not-checked'],
    ['only the number of payments matches', report('CLEAN', [['SUMMARY_TOTALS', 'VERIFIED', { printedDebitCount: 3 }]]), 'not-checked'],
    ['both printed totals match', report('CLEAN', [['SUMMARY_TOTALS', 'VERIFIED', { printedDebitTotal: 3, printedCreditTotal: 0 }]]), 'agrees'],
    ['read from pictures', report('REVIEW_RECOMMENDED', [TOTALS], { textSource: 'OCR' }), 'agrees-with-notes'],
    ['another check warns', report('REVIEW_RECOMMENDED', [TOTALS, ['DESCRIPTION_CORRUPTION', 'WARNING']]), 'agrees-with-notes'],
    ['only same-day order', report('REVIEW_RECOMMENDED', [SAME_DAY]), 'agrees-with-notes'],
    ['worth a look, no money check', report('REVIEW_RECOMMENDED', [['DESCRIPTION_CORRUPTION', 'WARNING']]), 'not-checked'],
    ['an older report', report(null, [TOTALS]), 'agrees'],
    ['a status this page does not know', report('SOMETHING_NEW', [TOTALS]), 'not-checked'],
  ])('%s', (_, v, expected) => {
    expect(amountsResult(v)).toBe(expected);
  });

  it('says which check agreed, the strongest first', () => {
    expect(whatAgreed(report('CLEAN', [['BALANCE_CHAIN', 'VERIFIED'], TOTALS]))).toBe('The whole statement adds up to the balance printed on it.');
    expect(whatAgreed(report('CLEAN', [SAME_DAY]))).toBe('The payments follow the balances printed beside them.');
  });

  it('lists each note once', () => {
    expect(notesOf(report('REVIEW_RECOMMENDED', [SAME_DAY, ['ROW_ACCOUNTING', 'WARNING'], ['COLUMN_AMBIGUITY', 'WARNING']], { textSource: 'OCR' }))).toEqual([
      "Some payments from the same day are listed in a different order from your bank's. The amounts are right.",
      'We read this statement from pictures of its pages, so a letter or number may be wrong.',
      '2 other checks found something to look at.',
    ]);
  });

  it('gives the two closing balances only when they are what differs', () => {
    const details = { expectedClosingBalance: 900, closingBalance: 950 };
    expect(closingBalances(report('NEEDS_ATTENTION', [['STATEMENT_TOTALS', 'FAILED', details]]))).toEqual({ expected: 900, printed: 950 });
    expect(closingBalances(report('CLEAN', [['STATEMENT_TOTALS', 'VERIFIED', details]]))).toBeNull();
  });
});
