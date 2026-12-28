import type { FreePlanLimitNotice } from '../api/endpoints';
import type { Account, BankInfo, DetectedAccountInfo, DuplicateMatch, ImportSummary, StagedAccountSection, StagedRow } from '../types';

/** Made-up statements for the Import page's tests. */
export function aBank(id: string, officialName: string | null = id): BankInfo {
  return {
    id, officialName, shortName: officialName ?? 'Other', colorHex: '#1d4f91', initials: id.slice(0, 2), logoPath: '',
    category: null, websiteUrl: null, ifscPrefix: null, supportedAccountTypes: [],
  };
}
export const HDFC = aBank('HDFC', 'HDFC Bank');
export const ICICI = aBank('ICICI', 'ICICI Bank');
export const OTHER = aBank('OTHER', null);

export function anAccount(id: string, over: Partial<Account> = {}): Account {
  return {
    id, name: `Account ${id}`, accountType: 'SAVINGS', balance: 0, bank: HDFC, accountNumberMasked: null, accountHolderName: null,
    lastImportedAt: null, lastStatementPeriodStart: null, lastStatementPeriodEnd: null, statementsCount: 1, transactionsCount: 1,
    status: 'ACTIVE', primarySource: 'MANUAL', aaSyncStale: false, ...over,
  };
}

export function aDetected(over: Partial<DetectedAccountInfo> = {}): DetectedAccountInfo {
  return {
    suggestedName: 'HDFC Bank', suggestedAccountType: 'SAVINGS', openingBalance: 1000, closingBalance: 900,
    statementPeriodStart: '2026-11-01', statementPeriodEnd: '2026-11-30', accountNumberMasked: 'XXXXXX4821', creditLimit: null,
    totalAmountDue: null, paymentDueDate: null, accountHolderName: null, branchName: null, ifscCode: null, bank: HDFC, bankSource: 'FILE',
    detectedProduct: 'SAVINGS', productConfidence: 0.95, productNeedsReview: false, productEvidence: [], productIdentityHash: null,
    principalAmount: null, interestRate: null, maturityDate: null, maturityAmount: null, installmentAmount: null,
    installmentsPaid: null, installmentsTotal: null, ...over,
  };
}

export function aRow(description: string, over: Partial<StagedRow> = {}): StagedRow {
  return {
    date: '2026-11-10', description, amount: 100, type: 'EXPENSE', suggestedCategory: 'Groceries', categorySource: 'rule',
    ruleId: null, likelyDuplicate: false, duplicateMatch: null, referenceNumber: null, balanceAfter: null, confidence: null,
    merchant: null, merchantConfidence: null, categoryConfidence: null, rowPosition: null, international: false,
    foreignCurrency: null, foreignAmount: null, ...over,
  };
}
export function aMatch(over: Partial<DuplicateMatch> = {}): DuplicateMatch {
  return {
    existingTransactionId: 't-1', existingAccountId: 'mine', existingDate: '2026-11-10', existingDescription: 'Already here',
    existingAmount: 100, existingType: 'EXPENSE', existingImportedAt: '2026-11-12T09:00:00Z', matchCount: 1, confidence: 'EXACT',
    reason: 'Same date, amount and description as an existing transaction.', ...over,
  };
}
/** A row that may already be in Fynora. */
export const aDuplicate = (description: string, over: Partial<StagedRow> = {}, match: Partial<DuplicateMatch> = {}): StagedRow =>
  aRow(description, { likelyDuplicate: true, duplicateMatch: aMatch(match), ...over });

export function aSection(rows: StagedRow[], detected: Partial<DetectedAccountInfo> = {}, over: Partial<StagedAccountSection> = {}): StagedAccountSection {
  return {
    detectedAccount: aDetected(detected), rows, totalParsed: rows.length, flaggedDuplicates: rows.filter((r) => r.likelyDuplicate).length,
    unparseableRows: [], verification: null, ...over,
  };
}

/** The Free plan's one month: November of a file that also covers October. */
export const A_LIMIT: FreePlanLimitNotice = {
  errorCode: 'STATEMENT_PERIOD_TOO_LONG', message: 'This statement covers 1 Oct 2026 to 30 Nov 2026.', coveredFrom: '2026-10-01',
  coveredTo: '2026-11-30', basis: 'PRINTED_PERIOD', latestMonthFrom: '2026-11-01', latestMonthTo: '2026-11-30', latestMonthRows: 2,
  latestMonthOpeningBalance: 950, latestMonthClosingBalance: 900,
};

export function aSummary(over: Partial<ImportSummary> = {}): ImportSummary {
  return {
    imported: 40, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0, accountsCreated: [], productsCreated: {},
    categoriesAssigned: {}, warnings: [], account: anAccount('mine', { name: 'HDFC Savings', accountNumberMasked: 'XX4821' }), totalCredits: 93500,
    totalDebits: 53083.05, statementOpeningBalance: 1000, statementClosingBalance: 900, statementPeriodStart: '2026-11-01',
    statementPeriodEnd: '2026-11-30', importDurationMs: 1234, source: 'PDF', statementImportId: 'st-1', duplicateOfStatementId: null, ...over,
  };
}
