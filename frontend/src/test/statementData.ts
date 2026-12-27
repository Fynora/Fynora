import type { AccountCoverage } from '../api/endpoints';
import type { AccountStatementGroup, StatementSummary, Transaction } from '../types';

/** Made-up statements for the Statement History tests. */
const bank = {
  id: 'OTHER', officialName: null, shortName: 'Other', colorHex: '#000000', initials: 'OT',
  logoPath: '', category: null, websiteUrl: null, ifscPrefix: null, supportedAccountTypes: [],
};

export function aStatement(id: string, start: string | null, end: string | null, over: Partial<StatementSummary> = {}): StatementSummary {
  return {
    id, fileName: `${id}.pdf`, statementPeriodStart: start, statementPeriodEnd: end,
    openingBalance: null, closingBalance: null, totalAmountDue: null, paymentDueDate: null,
    transactionsImported: 12, transactionsSkipped: 0, importedAt: '2026-12-01T10:00:00Z', duplicateCount: 0,
    storedSize: null, displayTitle: null, displaySubtitle: null, downloadFileName: null, summaryFileName: null,
    ...over,
  };
}

export function aGroup(id: string, accountName: string, statements: StatementSummary[], over: Partial<AccountStatementGroup> = {}): AccountStatementGroup {
  return {
    accountId: id, accountName, accountType: 'SAVINGS', bank, statements,
    deleted: false, deletedAt: null, primarySource: 'MANUAL', ...over,
  };
}

/** A gap is [first day, last day] with the balances either side; `approximate` lists the statements with no printed dates. */
export function aCoverage(group: AccountStatementGroup, gaps: [string, string, (number | null)?, (number | null)?][] = [],
  approximate: Record<string, [string, string]> = {}): AccountCoverage {
  const live = group.statements.filter((s) => !s.supersededBy);
  return {
    accountId: group.accountId, coverageStatus: gaps.length ? 'HAS_GAPS' : 'COMPLETE', coveredDays: 0, missingDays: 0,
    coveragePercentage: null, hasGaps: gaps.length > 0, hasOverlaps: false, hasNonStandardPeriods: false, hasDuplicatePeriods: false,
    segments: live.flatMap((s): AccountCoverage['segments'] => {
      const own = approximate[s.id];
      if (own) return [{ statementImportId: s.id, periodStart: own[0], periodEnd: own[1], classification: 'STANDARD', approximate: true }];
      if (!s.statementPeriodStart || !s.statementPeriodEnd) return [];
      return [{ statementImportId: s.id, periodStart: s.statementPeriodStart, periodEnd: s.statementPeriodEnd, classification: 'STANDARD', approximate: false }];
    }),
    gaps: gaps.map(([gapStart, gapEnd, balanceBefore = null, balanceAfter = null]) => ({
      gapStart, gapEnd, daysMissing: 0, delta: null, balanceBefore, balanceAfter,
    })),
    overlaps: [],
  };
}

export function aTransaction(id: string, date: string, amount: number, type: 'INCOME' | 'EXPENSE' = 'EXPENSE', over: Partial<Transaction> = {}): Transaction {
  return {
    id, accountId: 'a1', categoryId: 'c1', categoryName: 'Groceries', date, description: `Payment ${id}`, merchant: `Shop ${id}`,
    paymentMethod: 'UPI', amount, type, tags: [], notes: null, reconciliationStatus: 'OK',
    recurring: false, needsCategoryReview: false, pendingBankCorrection: false, categoryManuallySet: false,
    counterpartyType: 'UNKNOWN', international: false, foreignCurrency: null, foreignAmount: null, ...over,
  };
}
