import type { TransactionSummary } from '../api/endpoints';
import type { Account, Transaction } from '../types';
import { anAccount } from './accountData';

/** Made-up payments and totals for the Transactions screen's tests. */
export function aPayment(over: Partial<Transaction> & { id: string }): Transaction {
  return {
    accountId: 'a1', amount: 450, type: 'EXPENSE', date: '2026-12-25', merchant: 'sample shop', description: 'Sample Shop',
    categoryId: 'c-food', categoryName: 'Dining', reconciliationStatus: 'OK', needsCategoryReview: false, recurring: false,
    categoryManuallySet: false, international: false, pendingBankCorrection: false, ...over,
  } as Transaction;
}

export function someTotals(over: Partial<TransactionSummary> = {}): TransactionSummary {
  return {
    count: 3, spending: 48210, received: 92000, categories: [], buckets: [],
    notCounted: { count: 0, waiting: 0, waitingCount: 0 }, friendBills: 0, ...over,
  };
}

export const aPage = (content: Transaction[], over: { totalElements?: number; totalPages?: number; page?: number } = {}) => ({
  content, page: 0, size: 20, totalElements: content.length, totalPages: 1, ...over,
});

export const theAccounts: Account[] = [anAccount('a1', 'HDFC Savings'), anAccount('a2', 'ICICI Card')];
