import { describe, expect, it } from 'vitest';
import { beginReview, decide, setIncluded } from '../../lib/importReview';
import type { Account, BankInfo, DetectedAccountInfo, StagedAccountSection, StagedRow } from '../../types';
import { buildConfirm, buildMultiConfirm, buildReimportConfirm } from './confirmRequest';
import { initialSectionState, type SectionState } from './importSection';

/**
 * Exactly what is sent when the person presses Add. Every expected object below was recorded from the
 * Import page before its request code moved here, by driving the page with this same made-up input and
 * reading what the API was called with. A redesign of the page must not change one: if it would, stop
 * and find out why.
 */

const BANK: BankInfo = {
  id: 'SBI', officialName: 'State Bank of India', shortName: 'SBI', colorHex: '#000000', initials: 'SB', logoPath: '',
  category: null, websiteUrl: null, ifscPrefix: null, supportedAccountTypes: [],
};

const PLAIN: DetectedAccountInfo = {
  suggestedName: 'Imported Account', suggestedAccountType: 'SAVINGS', openingBalance: null, closingBalance: null,
  statementPeriodStart: null, statementPeriodEnd: null, accountNumberMasked: null, creditLimit: null,
  totalAmountDue: null, paymentDueDate: null, accountHolderName: null, branchName: null, ifscCode: null,
  detectedProduct: 'SAVINGS', productConfidence: 0.85, productNeedsReview: false, productEvidence: [],
  productIdentityHash: null, principalAmount: null, interestRate: null, maturityDate: null, maturityAmount: null,
  installmentAmount: null, installmentsPaid: null, installmentsTotal: null, bank: BANK, bankSource: 'FILE',
};
const SAVINGS: DetectedAccountInfo = {
  ...PLAIN, suggestedName: 'Test Savings', openingBalance: 1000.5, closingBalance: 500.25,
  statementPeriodStart: '2026-07-01', statementPeriodEnd: '2026-07-31', accountNumberMasked: 'XXXX1234',
  branchName: 'Test Branch', ifscCode: 'SBIN0XXXXXX', productIdentityHash: 'hash-1',
};
const CARD: DetectedAccountInfo = {
  ...PLAIN, suggestedName: 'Test Card', suggestedAccountType: 'CREDIT_CARD', detectedProduct: 'CREDIT_CARD',
  paymentDueDate: '2026-08-05', creditLimit: 50000,
};

function row(description: string, overrides: Partial<StagedRow> = {}): StagedRow {
  return {
    date: '2026-07-10', description, amount: 486, type: 'EXPENSE', suggestedCategory: 'Groceries', categorySource: 'rule',
    ruleId: null, likelyDuplicate: false, duplicateMatch: null, referenceNumber: null, balanceAfter: null,
    confidence: null, merchant: null, merchantConfidence: null, categoryConfidence: null, rowPosition: null,
    international: false, foreignCurrency: null, foreignAmount: null, ...overrides,
  };
}
const MATCH: StagedRow['duplicateMatch'] = {
  existingTransactionId: 't-1', existingAccountId: 'acct-1', existingDate: '2026-07-10', existingDescription: 'X',
  existingAmount: 45, existingType: 'EXPENSE', existingImportedAt: '2026-07-11T09:00:00Z', matchCount: 1,
  confidence: 'EXACT', reason: 'Same.',
};
const FOUR = [
  row('METRO FARE', { likelyDuplicate: true, duplicateMatch: MATCH, amount: 45, rowPosition: 1 }),
  row('SWIGGY ORDER', { likelyDuplicate: true, duplicateMatch: MATCH, amount: 210.5, rowPosition: 2 }),
  row('HOTEL PARIS', {
    ruleId: 'rule-1', categorySource: 'user_rule', categoryConfidence: 90, referenceNumber: 'REF1', balanceAfter: 900.25,
    rowPosition: 3, international: true, foreignCurrency: 'EUR', foreignAmount: 12.5,
  }),
  row('SALARY', { type: 'INCOME', amount: 5000, suggestedCategory: 'Salary', rowPosition: 4 }),
];

const MINE = { id: 'acct-1', accountType: 'SAVINGS', accountNumberMasked: 'XXXX1234', bank: BANK } as Account;

function section(detectedAccount: DetectedAccountInfo, rows: StagedRow[], accounts: Account[] = []): SectionState {
  return initialSectionState({ detectedAccount, rows, unparseableRows: [] } as unknown as StagedAccountSection, accounts);
}
/** The first duplicate added, the second skipped, SALARY unticked, and HOTEL PARIS moved to Travel. */
function answered(s: SectionState): SectionState {
  const decided = decide(s.rows, decide(s.rows, s.review, 0, 'import'), 1, 'skip');
  return { ...s, review: setIncluded(decided, 3, false), chosenCategory: s.chosenCategory.map((c, i) => (i === 2 ? 'Travel' : c)) };
}
const NO_NAME_QUESTION = { existingAccounts: [], ownershipAcknowledged: false, holderIsMine: false };

const FOUR_SENT = [
  {
    date: '2026-07-10', description: 'METRO FARE', amount: 45, type: 'EXPENSE', category: 'Groceries',
    include: true, categorySource: 'rule', ruleId: null, categoryConfidence: null, rowPosition: 1,
    international: false, foreignCurrency: null, foreignAmount: null, likelyDuplicate: true,
    referenceNumber: null, balanceAfter: null, confirmedNotDuplicate: true,
  },
  {
    date: '2026-07-10', description: 'SWIGGY ORDER', amount: 210.5, type: 'EXPENSE',
    category: 'Groceries', include: false, categorySource: 'rule', ruleId: null,
    categoryConfidence: null, rowPosition: 2, international: false, foreignCurrency: null,
    foreignAmount: null, likelyDuplicate: true, referenceNumber: null, balanceAfter: null,
    confirmedNotDuplicate: false,
  },
  {
    date: '2026-07-10', description: 'HOTEL PARIS', amount: 486, type: 'EXPENSE', category: 'Travel',
    include: true, categorySource: 'user_rule', ruleId: 'rule-1', categoryConfidence: 90, rowPosition: 3,
    international: true, foreignCurrency: 'EUR', foreignAmount: 12.5, likelyDuplicate: false,
    referenceNumber: 'REF1', balanceAfter: 900.25, confirmedNotDuplicate: false,
  },
  {
    date: '2026-07-10', description: 'SALARY', amount: 5000, type: 'INCOME', category: 'Salary',
    include: false, categorySource: 'rule', ruleId: null, categoryConfidence: null, rowPosition: 4,
    international: false, foreignCurrency: null, foreignAmount: null, likelyDuplicate: false,
    referenceNumber: null, balanceAfter: null, confirmedNotDuplicate: false,
  },
];
const SHOP_SENT = [
  {
    date: '2026-07-10', description: 'SHOP', amount: 486, type: 'EXPENSE', category: 'Groceries',
    include: true, categorySource: 'rule', ruleId: null, categoryConfidence: null, rowPosition: null,
    international: false, foreignCurrency: null, foreignAmount: null, likelyDuplicate: false,
    referenceNumber: null, balanceAfter: null, confirmedNotDuplicate: false,
  },
];

describe('what is sent on Add', () => {
  it('one account, existing: two duplicates answered differently, one row unticked, one category changed', () => {
    const s = answered(section(SAVINGS, FOUR, [MINE]));

    expect(buildConfirm('session-1', s, { ...NO_NAME_QUESTION, existingAccounts: [MINE] })).toEqual({
      sessionId: 'session-1', rows: FOUR_SENT, existingAccountId: 'acct-1', newAccount: null,
      statementOpeningBalance: 1000.5, statementClosingBalance: 500.25, statementPeriodStart: '2026-07-01',
      statementPeriodEnd: '2026-07-31', totalAmountDue: null, paymentDueDate: null,
    });
  });

  it('one account, new: typed name, opening balance, credit limit and due date', () => {
    const s = {
      ...section(CARD, [row('SHOP')]), newName: ' My card ', newOpeningBalance: '2500.75', newCreditLimit: '80000', newDueDate: '2026-08-09',
    };

    expect(buildConfirm('session-1', s, NO_NAME_QUESTION)).toEqual({
      sessionId: 'session-1', rows: SHOP_SENT, existingAccountId: null,
      newAccount: {
        name: 'My card', accountType: 'CREDIT_CARD', openingBalance: 2500.75, creditLimit: 80000,
        dueDate: '2026-08-09', accountHolderName: null, accountNumberMasked: null, bankId: 'SBI',
        branchName: null, ifscCode: null, detectedProduct: 'CREDIT_CARD', productIdentityHash: null,
        principalAmount: null, interestRate: null, maturityDate: null, maturityAmount: null,
        installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      },
      statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: null,
      statementPeriodEnd: null, totalAmountDue: null, paymentDueDate: '2026-08-05',
    });
  });

  it('a card with the amount owed typed', () => {
    const s = { ...section(CARD, [row('SHOP')]), amountOwed: '12,345.67' };

    expect(buildConfirm('session-1', s, NO_NAME_QUESTION)).toEqual({
      sessionId: 'session-1', rows: SHOP_SENT, existingAccountId: null,
      newAccount: {
        name: 'Test Card', accountType: 'CREDIT_CARD', openingBalance: null, creditLimit: 50000,
        dueDate: '2026-08-05', accountHolderName: null, accountNumberMasked: null, bankId: 'SBI',
        branchName: null, ifscCode: null, detectedProduct: 'CREDIT_CARD', productIdentityHash: null,
        principalAmount: null, interestRate: null, maturityDate: null, maturityAmount: null,
        installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      },
      statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: null,
      statementPeriodEnd: null, totalAmountDue: null, paymentDueDate: '2026-08-05',
      amountOwedToday: 12345.67,
    });
  });

  it('the same card with the amount owed skipped sends no amount', () => {
    const s = { ...section(CARD, [row('SHOP')]), amountOwed: '500', amountOwedSkipped: true };

    expect(buildConfirm('session-1', s, NO_NAME_QUESTION)).toEqual({
      sessionId: 'session-1', rows: SHOP_SENT, existingAccountId: null,
      newAccount: {
        name: 'Test Card', accountType: 'CREDIT_CARD', openingBalance: null, creditLimit: 50000,
        dueDate: '2026-08-05', accountHolderName: null, accountNumberMasked: null, bankId: 'SBI',
        branchName: null, ifscCode: null, detectedProduct: 'CREDIT_CARD', productIdentityHash: null,
        principalAmount: null, interestRate: null, maturityDate: null, maturityAmount: null,
        installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      },
      statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: null,
      statementPeriodEnd: null, totalAmountDue: null, paymentDueDate: '2026-08-05',
    });
  });

  it("the name question answered with keep the statement's name", () => {
    const s = section({ ...SAVINGS, accountHolderName: 'Sample Holder' }, [row('SHOP')]);

    expect(buildConfirm('session-1', s, { ...NO_NAME_QUESTION, ownershipAcknowledged: true })).toEqual({
      sessionId: 'session-1', rows: SHOP_SENT, existingAccountId: null,
      newAccount: {
        name: 'Test Savings', accountType: 'SAVINGS', openingBalance: 1000.5, creditLimit: null,
        dueDate: null, accountHolderName: 'Sample Holder', accountNumberMasked: 'XXXX1234', bankId: 'SBI',
        branchName: 'Test Branch', ifscCode: 'SBIN0XXXXXX', detectedProduct: 'SAVINGS',
        productIdentityHash: 'hash-1', principalAmount: null, interestRate: null, maturityDate: null,
        maturityAmount: null, installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      },
      statementOpeningBalance: 1000.5, statementClosingBalance: 500.25, statementPeriodStart: '2026-07-01',
      statementPeriodEnd: '2026-07-31', totalAmountDue: null, paymentDueDate: null,
      userConfirmedContinue: true,
    });
  });

  it('the name question answered with this is my account', () => {
    const s = section({ ...SAVINGS, accountHolderName: 'Sample Holder' }, [row('SHOP')]);

    expect(buildConfirm('session-1', s, { ...NO_NAME_QUESTION, ownershipAcknowledged: true, holderIsMine: true })).toEqual({
      sessionId: 'session-1', rows: SHOP_SENT, existingAccountId: null,
      newAccount: {
        name: 'Test Savings', accountType: 'SAVINGS', openingBalance: 1000.5, creditLimit: null,
        dueDate: null, accountHolderName: 'Sample Holder', accountNumberMasked: 'XXXX1234', bankId: 'SBI',
        branchName: 'Test Branch', ifscCode: 'SBIN0XXXXXX', detectedProduct: 'SAVINGS',
        productIdentityHash: 'hash-1', principalAmount: null, interestRate: null, maturityDate: null,
        maturityAmount: null, installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      },
      statementOpeningBalance: 1000.5, statementClosingBalance: 500.25, statementPeriodStart: '2026-07-01',
      statementPeriodEnd: '2026-07-31', totalAmountDue: null, paymentDueDate: null,
      userConfirmedContinue: true, holderIsMine: true,
    });
  });

  it('importing again: no session or new account, the password and the key are sent, the amount owed is not', () => {
    const s = { ...answered(section({ ...SAVINGS, closingBalance: null }, FOUR, [MINE])), amountOwed: '500' };

    expect(buildReimportConfirm(s, NO_NAME_QUESTION, 'test-password', 'key-1')).toEqual({
      rows: FOUR_SENT, existingAccountId: 'acct-1', statementOpeningBalance: 1000.5,
      statementClosingBalance: null, statementPeriodStart: '2026-07-01', statementPeriodEnd: '2026-07-31',
      totalAmountDue: null, paymentDueDate: null, password: 'test-password', idempotencyKey: 'key-1',
    });
  });

  it('two accounts: each has its own rows, account and figures', () => {
    const sections = [
      answered(section(SAVINGS, FOUR, [MINE])),
      { ...section(CARD, [row('SHOP')], [MINE]), amountOwed: '2500' },
    ];

    expect(buildMultiConfirm('session-multi-1', sections, { existingAccounts: [MINE] })).toEqual({
      sessionId: 'session-multi-1',
      sections: [
        {
          rows: FOUR_SENT, existingAccountId: 'acct-1', newAccount: null, statementOpeningBalance: 1000.5,
          statementClosingBalance: 500.25, statementPeriodStart: '2026-07-01',
          statementPeriodEnd: '2026-07-31', totalAmountDue: null, paymentDueDate: null,
        },
        {
          rows: SHOP_SENT, existingAccountId: null,
          newAccount: {
            name: 'Test Card', accountType: 'CREDIT_CARD', openingBalance: null, creditLimit: 50000,
            dueDate: '2026-08-05', accountHolderName: null, accountNumberMasked: null, bankId: 'SBI',
            branchName: null, ifscCode: null, detectedProduct: 'CREDIT_CARD', productIdentityHash: null,
            principalAmount: null, interestRate: null, maturityDate: null, maturityAmount: null,
            installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
          },
          statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: null,
          statementPeriodEnd: null, totalAmountDue: null, paymentDueDate: '2026-08-05', amountOwedToday: 2500,
        },
      ],
    });
  });

  it('only the latest month: rows outside it are sent unticked', () => {
    const s = section(SAVINGS, [row('JUNE', { date: '2026-06-12' }), row('JULY')]);

    expect(buildConfirm('session-1', { ...s, review: setIncluded(s.review, 0, false) }, NO_NAME_QUESTION)).toEqual({
      sessionId: 'session-1',
      rows: [
        {
          date: '2026-06-12', description: 'JUNE', amount: 486, type: 'EXPENSE', category: 'Groceries',
          include: false, categorySource: 'rule', ruleId: null, categoryConfidence: null, rowPosition: null,
          international: false, foreignCurrency: null, foreignAmount: null, likelyDuplicate: false,
          referenceNumber: null, balanceAfter: null, confirmedNotDuplicate: false,
        },
        {
          date: '2026-07-10', description: 'JULY', amount: 486, type: 'EXPENSE', category: 'Groceries',
          include: true, categorySource: 'rule', ruleId: null, categoryConfidence: null, rowPosition: null,
          international: false, foreignCurrency: null, foreignAmount: null, likelyDuplicate: false,
          referenceNumber: null, balanceAfter: null, confirmedNotDuplicate: false,
        },
      ],
      existingAccountId: null,
      newAccount: {
        name: 'Test Savings', accountType: 'SAVINGS', openingBalance: 1000.5, creditLimit: null,
        dueDate: null, accountHolderName: null, accountNumberMasked: 'XXXX1234', bankId: 'SBI',
        branchName: 'Test Branch', ifscCode: 'SBIN0XXXXXX', detectedProduct: 'SAVINGS',
        productIdentityHash: 'hash-1', principalAmount: null, interestRate: null, maturityDate: null,
        maturityAmount: null, installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      },
      statementOpeningBalance: 1000.5, statementClosingBalance: 500.25, statementPeriodStart: '2026-07-01',
      statementPeriodEnd: '2026-07-31', totalAmountDue: null, paymentDueDate: null,
    });
  });

  it('before a statement is read there is no account to describe, and nothing breaks', () => {
    const s = { ...section(PLAIN, []), detectedAccount: null, review: beginReview([]) };

    expect(buildConfirm('session-1', s, NO_NAME_QUESTION)).toMatchObject({ rows: [], statementOpeningBalance: null, statementPeriodEnd: null });
  });
});
