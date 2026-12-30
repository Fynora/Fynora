import type { Account, BankInfo, DashboardSummary } from '../types';

/** Made-up accounts for the Accounts page tests. */
export const TODAY = '2026-12-29';

export const aBank = (id: string, officialName: string | null): BankInfo => ({
  id, officialName, shortName: officialName ?? 'Other', colorHex: '#1D4E89', initials: id.slice(0, 2),
  logoPath: '', category: null, websiteUrl: null, ifscPrefix: null, supportedAccountTypes: [],
});

export const notKnown = { balance: 0, balanceSource: 'NOT_KNOWN', balanceAsOf: null, paymentsAfterBalance: null } as const;

export function anAccount(id: string, name: string, over: Partial<Account> = {}): Account {
  return {
    id, name, accountType: 'SAVINGS', balance: 5000, bank: aBank('SAMPLE', 'Sample Bank'), accountNumberMasked: null,
    lastImportedAt: null, lastStatementPeriodStart: null, lastStatementPeriodEnd: null, statementsCount: 0, transactionsCount: 0,
    status: 'ACTIVE', primarySource: 'MANUAL', aaSyncStale: false,
    balanceSource: 'STATEMENT', balanceAsOf: '2026-11-30', paymentsAfterBalance: 0, handTypedPayments: 0, version: 1, ...over,
  };
}
export const aCard = (id: string, name: string, over: Partial<Account> = {}) => anAccount(id, name, { accountType: 'CREDIT_CARD', ...over });

export const aSummary = (over: Partial<DashboardSummary> = {}) => ({
  currentBalance: 0, totalAssets: 0, totalLiabilities: 0, netWorth: 0, cardsWithUnknownAmountOwed: 0, accountsWithUnknownBalance: 0, ...over,
} as DashboardSummary);
