import {
  canConfirmMultiImport, initialSectionState, outstandingMultiCount, sectionLabel, type SectionState,
} from './multiAccountReview';
import type { Account, DetectedAccountInfo, StagedAccountSection, StagedRow } from '../types';

const KOTAK = {
  id: 'bank-kotak', officialName: 'Kotak Mahindra Bank', shortName: 'Kotak', colorHex: '#003874',
  initials: 'K', logoPath: '', category: 'PRIVATE' as const, websiteUrl: null, ifscPrefix: 'KKBK',
  supportedAccountTypes: ['SAVINGS'],
};
const HDFC = { ...KOTAK, id: 'bank-hdfc', shortName: 'HDFC', officialName: 'HDFC Bank', ifscPrefix: 'HDFC' };

function account(over: Partial<Account>): Account {
  return {
    id: 'acc-1', name: 'Kotak Savings', accountType: 'SAVINGS', balance: 0, bank: KOTAK,
    accountNumberMasked: null, lastImportedAt: null, lastStatementPeriodStart: null,
    lastStatementPeriodEnd: null, statementsCount: 0, transactionsCount: 0, status: 'ACTIVE',
    ...over,
  } as Account;
}

function detected(over: Partial<DetectedAccountInfo>): DetectedAccountInfo {
  return {
    suggestedName: 'Kotak Savings', suggestedAccountType: 'SAVINGS', openingBalance: null,
    closingBalance: null, statementPeriodStart: null, statementPeriodEnd: null,
    accountNumberMasked: null, creditLimit: null, totalAmountDue: null, paymentDueDate: null,
    accountHolderName: null, branchName: null, ifscCode: null, bank: KOTAK,
    detectedProduct: 'SAVINGS', productConfidence: 0.9, productNeedsReview: false,
    productEvidence: [], productIdentityHash: null, principalAmount: null, interestRate: null,
    maturityDate: null, maturityAmount: null, installmentAmount: null, installmentsPaid: null,
    installmentsTotal: null,
    ...over,
  } as DetectedAccountInfo;
}

function stagedRow(over: Partial<StagedRow> = {}): StagedRow {
  return {
    date: '2026-07-10', description: 'Coffee', amount: 45, type: 'EXPENSE',
    suggestedCategory: 'Food', categorySource: 'rule', ruleId: null, likelyDuplicate: false,
    referenceNumber: null, balanceAfter: null, duplicateMatch: null, rowPosition: null,
    categoryConfidence: null,
    ...over,
  };
}

function duplicateRow(): StagedRow {
  return stagedRow({
    likelyDuplicate: true,
    duplicateMatch: {
      existingTransactionId: 'txn-1', existingAccountId: 'acc-1', existingDate: '2026-07-10',
      existingDescription: 'Coffee', existingAmount: 45, existingType: 'EXPENSE',
      existingImportedAt: '2026-07-01T00:00:00Z', matchCount: 1, confidence: 'EXACT', reason: 'Same date and amount',
    },
  });
}

function section(over: Partial<StagedAccountSection> = {}): StagedAccountSection {
  return {
    detectedAccount: detected({}),
    rows: [stagedRow()],
    totalParsed: 1,
    flaggedDuplicates: 0,
    unparseableRows: [],
    ...over,
  };
}

describe('initialSectionState', () => {
  it('starts every non-duplicate row included and every duplicate row excluded-but-unresolved', () => {
    const s = initialSectionState(section({ rows: [stagedRow(), duplicateRow()] }), []);
    expect(s.review.included).toEqual([true, false]);
    expect(s.review.decisions).toEqual(['import', 'unresolved']);
  });

  it('defaults to a new account when nothing existing matches this section', () => {
    const s = initialSectionState(section({ detectedAccount: detected({ bank: KOTAK }) }), [
      account({ bank: HDFC }),
    ]);
    expect(s.accountChoice).toBe('new');
    expect(s.selectedAccountId).toBe('');
  });

  it('preselects the matching existing account for this section specifically', () => {
    // The bug this mirrors on web: a composite statement's OTHER section (a different bank) must
    // not also default to this match.
    const kotak = account({ id: 'acc-kotak', bank: KOTAK, accountNumberMasked: 'XXXX4587' });
    const s = initialSectionState(
      section({ detectedAccount: detected({ bank: KOTAK, accountNumberMasked: 'XXXX4587' }) }),
      [kotak]
    );
    expect(s.accountChoice).toBe('existing');
    expect(s.selectedAccountId).toBe('acc-kotak');
  });

  it('prefills the new-account form from this section\'s own detected fields', () => {
    const s = initialSectionState(
      section({ detectedAccount: detected({ suggestedName: 'HDFC Credit Card', suggestedAccountType: 'CREDIT_CARD', creditLimit: 50000 }) }),
      []
    );
    expect(s.accountForm.name).toBe('HDFC Credit Card');
    expect(s.accountForm.accountType).toBe('CREDIT_CARD');
    expect(s.accountForm.creditLimit).toBe('50000');
  });
});

function stateFrom(sections: Partial<SectionState>[]): SectionState[] {
  return sections.map((over) => ({
    detectedAccount: detected({}), rows: [stagedRow()], review: { included: [true], decisions: ['import'] },
    chosenCategory: ['Food'], unparseableRows: [], accountChoice: 'new', selectedAccountId: '',
    accountForm: { name: '', accountType: 'SAVINGS', openingBalance: '', creditLimit: '', dueDate: '' },
    ...over,
  }));
}

describe('outstandingMultiCount', () => {
  it('sums unresolved duplicate questions across every section', () => {
    const sections = stateFrom([
      { rows: [duplicateRow()], review: { included: [false], decisions: ['unresolved'] } },
      { rows: [duplicateRow(), duplicateRow()], review: { included: [false, false], decisions: ['unresolved', 'unresolved'] } },
    ]);
    expect(outstandingMultiCount(sections)).toBe(3);
  });

  it('is zero once every section has answered its own questions', () => {
    const sections = stateFrom([
      { rows: [duplicateRow()], review: { included: [true], decisions: ['import'] } },
    ]);
    expect(outstandingMultiCount(sections)).toBe(0);
  });
});

describe('canConfirmMultiImport', () => {
  it('allows confirming once every section is resolved and has a destination', () => {
    expect(canConfirmMultiImport(stateFrom([{}, {}]))).toBe(true);
  });

  it('blocks while any section has an unanswered duplicate question', () => {
    const sections = stateFrom([
      {},
      { rows: [duplicateRow()], review: { included: [false], decisions: ['unresolved'] } },
    ]);
    expect(canConfirmMultiImport(sections)).toBe(false);
  });

  it('blocks when a section is set to "an existing account" with nothing selected', () => {
    // Reachable by tapping the chip on ONE section's card without picking a row on it -- the other
    // section can be perfectly filled in and this must still block, since confirmMulti posts every
    // section together.
    const sections = stateFrom([
      { accountChoice: 'existing', selectedAccountId: 'acc-1' },
      { accountChoice: 'existing', selectedAccountId: '' },
    ]);
    expect(canConfirmMultiImport(sections)).toBe(false);
  });

  it('does not require anything to be ticked, matching the reviewed web behaviour', () => {
    const sections = stateFrom([{ review: { included: [false], decisions: ['import'] } }]);
    expect(canConfirmMultiImport(sections)).toBe(true);
  });
});

describe('sectionLabel', () => {
  it('names the position and, when known, the bank', () => {
    const s = { detectedAccount: detected({ bank: HDFC }) };
    expect(sectionLabel(s, 0, 2)).toBe('Account 1 of 2 — HDFC Bank');
  });

  it('omits the bank suffix when the statement did not identify one', () => {
    const s = { detectedAccount: detected({ bank: { ...KOTAK, id: 'OTHER', officialName: null } }) };
    expect(sectionLabel(s, 1, 2)).toBe('Account 2 of 2');
  });
});
