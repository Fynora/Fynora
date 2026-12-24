import { canConfirmImport, type ImportGateState } from './importGate';
import {
  categoryGuessCount, checkDuplicatesLabel, fileIntoCollapsed, importBarMessage, reviewLists, skipAllLabel,
} from './importQuestions';
import type { DuplicateDecision } from './importReview';
import { flaggedRows } from '../components/verificationFlags';
import type { StagedRow } from '../types';

function row(over: Partial<StagedRow> = {}): StagedRow {
  return {
    date: '2026-09-05', description: 'Sample Mart', amount: 100, type: 'EXPENSE', suggestedCategory: 'Groceries',
    categorySource: 'rule', ruleId: null, likelyDuplicate: false, referenceNumber: null, balanceAfter: null,
    duplicateMatch: null, rowPosition: null, categoryConfidence: null, international: false, foreignCurrency: null,
    foreignAmount: null, ...over,
  };
}

const DUP = {
  likelyDuplicate: true,
  duplicateMatch: {
    existingTransactionId: 't1', existingAccountId: null, existingDate: '2026-09-05', existingDescription: 'Sample Tv',
    existingAmount: 649, existingType: 'EXPENSE' as const, existingImportedAt: '2026-10-01T00:00:00Z', matchCount: 1,
    confidence: 'EXACT' as const, reason: 'Same date and amount',
  },
};

const NO_FLAGS = { balance: null, description: null };

describe('reviewLists', () => {
  const rows = [row(), row(), row(), row(DUP), row()];
  const open: DuplicateDecision[] = ['import', 'import', 'import', 'unresolved', 'import'];
  const answered: DuplicateDecision[] = ['import', 'import', 'import', 'skip', 'import'];

  it('puts every row in one list, in statement order', () => {
    expect(reviewLists(rows, open, { balance: null, description: [1] }, new Set()))
      .toEqual({ duplicates: [3], toCheck: [1], ready: [0, 2, 4] });
  });

  it('keeps an answered duplicate with the duplicates', () => {
    expect(reviewLists(rows, answered, NO_FLAGS, new Set())).toEqual({ duplicates: [3], toCheck: [], ready: [0, 1, 2, 4] });
  });

  it('moves a mark said to look right to the ready rows', () => {
    expect(reviewLists(rows, open, { balance: [0], description: [1] }, new Set([1])))
      .toEqual({ duplicates: [3], toCheck: [0], ready: [1, 2, 4] });
  });

  it('counts a row with two marks once', () => {
    expect(reviewLists(rows, open, { balance: [0, 2], description: [2, 4] }, new Set([4])).toCheck).toEqual([0, 2]);
  });

  it('asks about the duplicate first, and the mark on the same row after', () => {
    const flags = { balance: [3], description: [3] };
    expect(reviewLists(rows, open, flags, new Set()).toCheck).toEqual([]);
    expect(reviewLists(rows, rows.map(() => 'import'), flags, new Set())).toMatchObject({ duplicates: [3], toCheck: [3] });
    expect(reviewLists(rows, answered, flags, new Set([3]))).toEqual({ duplicates: [3], toCheck: [], ready: [0, 1, 2, 4] });
  });

  it('has nothing to check on a duplicate that was skipped, or in a month left out', () => {
    const flags = { balance: [1, 3], description: null };
    expect(reviewLists(rows, answered, flags, new Set()).toCheck).toEqual([1]);
    expect(reviewLists(rows, answered, flags, new Set(), (i) => i !== 1)).toEqual({ duplicates: [3], toCheck: [], ready: [0, 1, 2, 4] });
  });

  it('does not ask about a duplicate this import cannot include', () => {
    expect(reviewLists(rows, open, NO_FLAGS, new Set(), (i) => i !== 3)).toEqual({ duplicates: [], toCheck: [], ready: [0, 1, 2, 3, 4] });
  });
});

describe('duplicate wording', () => {
  it('fits any number', () => {
    expect([1, 2, 7].map(checkDuplicatesLabel)).toEqual(['Check 1 possible duplicate', 'Check 2 possible duplicates', 'Check 7 possible duplicates']);
    expect([2, 3].map(skipAllLabel)).toEqual(['Both the same, skip', 'All the same, skip']);
  });
});

describe('categoryGuessCount', () => {
  it('counts only included rows whose category is a guess', () => {
    const rows = [
      row({ categorySource: 'default' }), row({ categorySource: 'structural_p2p' }),
      row({ categorySource: 'default' }), row({ categorySource: 'learned' }),
    ];
    expect(categoryGuessCount(rows, [true, true, false, true])).toBe(2);
  });
});

describe('fileIntoCollapsed', () => {
  const ok = {
    isReimport: false, accountChoice: 'existing' as const, selectedAccountId: 'a1',
    amountOwedInvalid: false, newAccountBankMissing: false,
  };
  it('folds for a chosen existing account with nothing to fix', () => expect(fileIntoCollapsed(ok)).toBe(true));
  it('folds for a re-import', () =>
    expect(fileIntoCollapsed({ ...ok, isReimport: true, selectedAccountId: '' })).toBe(true));
  it('stays open for a new account', () => expect(fileIntoCollapsed({ ...ok, accountChoice: 'new' })).toBe(false));
  it('stays open with no account picked', () => expect(fileIntoCollapsed({ ...ok, selectedAccountId: '' })).toBe(false));
  it('stays open while the amount owed is invalid', () =>
    expect(fileIntoCollapsed({ ...ok, amountOwedInvalid: true })).toBe(false));
  it('stays open while the bank is missing', () =>
    expect(fileIntoCollapsed({ ...ok, newAccountBankMissing: true })).toBe(false));
});

describe('importBarMessage', () => {
  const clear: ImportGateState = {
    includedCount: 3, outstanding: 0, isReimport: false, accountChoice: 'existing', selectedAccountId: 'a1',
    freePlanLimitBlocks: false, amountOwedInvalid: false, newAccountBankMissing: false,
  };
  const blocked = (text: string) => ({ kind: 'blocked', text });

  it('says nothing while questions are open: the button leads to them', () =>
    expect(importBarMessage({ ...clear, outstanding: 2, includedCount: 0, selectedAccountId: '' }, 3)).toBeNull());
  it('names an account not chosen first', () =>
    expect(importBarMessage({ ...clear, selectedAccountId: '' }, 0)).toEqual(blocked('Choose an account to import into')));
  it('then a missing bank', () =>
    expect(importBarMessage({ ...clear, accountChoice: 'new', newAccountBankMissing: true }, 0))
      .toEqual(blocked("Choose the new account's bank to import")));
  it('then an invalid amount owed', () =>
    expect(importBarMessage({ ...clear, amountOwedInvalid: true }, 0)).toEqual(blocked('Fix the amount owed to import')));
  it('then the Free plan limit', () =>
    expect(importBarMessage({ ...clear, freePlanLimitBlocks: true }, 0))
      .toEqual(blocked("This statement is over the Free plan's one-month limit")));
  it('then nothing included', () =>
    expect(importBarMessage({ ...clear, includedCount: 0 }, 0)).toEqual(blocked('Choose at least one transaction to import')));

  it('asks to check flagged rows when nothing blocks', () => {
    expect(importBarMessage(clear, 2)).toEqual({ kind: 'check', text: '2 rows to check' });
    expect(importBarMessage(clear, 1)).toEqual({ kind: 'check', text: '1 row to check' });
  });
  it('says nothing when there is nothing to say', () => expect(importBarMessage(clear, 0)).toBeNull());
  it('never asks a re-import to choose an account', () =>
    expect(importBarMessage({ ...clear, isReimport: true, selectedAccountId: '' }, 0)).toBeNull());

  it('names a reason exactly when canConfirmImport refuses, unless questions are open', () => {
    const states: ImportGateState[] = [];
    for (const includedCount of [0, 3])
      for (const outstanding of [0, 1])
        for (const isReimport of [false, true])
          for (const accountChoice of ['existing', 'new'] as const)
            for (const selectedAccountId of ['', 'a1'])
              for (const freePlanLimitBlocks of [false, true])
                for (const amountOwedInvalid of [false, true])
                  for (const newAccountBankMissing of [false, true])
                    states.push({
                      includedCount, outstanding, isReimport, accountChoice, selectedAccountId,
                      freePlanLimitBlocks, amountOwedInvalid, newAccountBankMissing,
                    });
    expect(states).toHaveLength(256);
    for (const s of states) {
      if (s.outstanding > 0) expect([s, canConfirmImport(s), importBarMessage(s, 0)]).toEqual([s, false, null]);
      else expect([s, importBarMessage(s, 0)?.kind === 'blocked']).toEqual([s, !canConfirmImport(s)]);
    }
  });
});

// Spec 2026-11-09: rows whose balance disagreed only through same-day order are not rows to check.
// Built through the real flaggedRows, so this proves the whole path from the server's flag.
describe('same-day order rows', () => {
  const sameDayReport = (sameDayOrderOnly: boolean) => ({
    headerReconstructionUncertain: false, textSource: 'NATIVE_PDF' as const, reliabilityStatus: null,
    findings: [{
      rule: 'BALANCE_CHAIN', outcome: 'WARNING' as const,
      details: {
        rowsChecked: 3, discrepancies: [{ displayIndex: 0 }, { displayIndex: 1 }],
        ...(sameDayOrderOnly ? { sameDayOrderOnly: true } : {}),
      },
    }],
  });
  const rows = [row(), row(), row()];
  const decisions: DuplicateDecision[] = ['import', 'import', 'import'];

  it('are neither questions nor counted as rows to check', () => {
    const flagged = flaggedRows(sameDayReport(true) as never, rows.length);

    expect(reviewLists(rows, decisions, flagged, new Set()).toCheck).toEqual([]);
  });

  it('while the same rows without the flag still are', () => {
    const flagged = flaggedRows(sameDayReport(false) as never, rows.length);

    expect(reviewLists(rows, decisions, flagged, new Set()).toCheck).toEqual([0, 1]);
  });
});
