import { describe, expect, it } from 'vitest';
import type { ReviewAnswers } from '../../api/endpoints';
import { A_LIMIT, HDFC, ICICI, aDuplicate, anAccount, aRow, aSection } from '../../test/importData';
import { checkReducer, startCheck, type CheckAction, type CheckState } from './importState';
import { toSavedAnswers, withSavedAnswers } from './savedAnswers';

const mine = anAccount('mine', { accountNumberMasked: 'XX4821' });
const other = anAccount('other', { bank: ICICI });
const accounts = [mine, other];
const CATEGORIES = ['Groceries', 'Rent', 'Travel'];
const rows = [
  aDuplicate('A', { date: '2026-10-05' }), aDuplicate('B'), aRow('C'), aRow('D', { suggestedCategory: 'From file', categorySource: 'file' }), aDuplicate('E'),
];
const after = (state: CheckState, ...actions: CheckAction[]) => actions.reduce(checkReducer, state);
/** Sent, stored as JSON, and put on a page opened afresh. */
const roundTrip = (state: CheckState, fresh: CheckState, saved = JSON.parse(JSON.stringify(toSavedAnswers(state, 4))) as ReviewAnswers) =>
  withSavedAnswers(fresh, saved, accounts, CATEGORIES);

const one = (over: Partial<Parameters<typeof startCheck>[0]> = {}) => startCheck({ sections: [aSection(rows)], accounts, ...over });
const ANSWERS: CheckAction[] = [
  { type: 'decide', section: 0, index: 0, decision: 'import' },
  { type: 'decide', section: 0, index: 1, decision: 'skip' },
  { type: 'tick', section: 0, index: 2, include: false },
  { type: 'category', section: 0, index: 1, category: 'Rent' },
];

describe('saved answers', () => {
  it('hold no rows when nothing was changed, and no text of any payment ever', () => {
    expect(toSavedAnswers(one(), 0)).toEqual({
      revision: 0, latestMonthOnly: false, claimHolder: false,
      sections: [{
        rows: [], accountChoice: 'existing', selectedAccountId: 'mine', differentAccountAccepted: null, newAccount: null, amountOwed: '', amountOwedSkipped: false,
      }],
    });
    expect(toSavedAnswers(after(one(), ...ANSWERS), 3)).toMatchObject({
      revision: 3,
      sections: [{ rows: [
        { position: 0, include: null, decision: 'import', category: null },
        { position: 1, include: null, decision: 'skip', category: 'Rent' },
        { position: 2, include: false, decision: null, category: null },
      ] }],
    });
  });

  it('come back as they were: one account', () => {
    const state = after(one(), ...ANSWERS, { type: 'choose-account', section: 0, accountId: 'other' },
      { type: 'accept-different', section: 0, accepted: true }, { type: 'claim-holder', on: true });
    expect(roundTrip(state, one())).toEqual({ state, lostAccount: false });
  });

  it('come back as they were: two accounts', () => {
    const two = () => startCheck({ sections: [aSection(rows), aSection(rows, { bank: ICICI, accountNumberMasked: null })], accounts });
    const state = after(two(), { type: 'decide', section: 1, index: 1, decision: 'import' }, { type: 'tick', section: 0, index: 3, include: false });
    expect(roundTrip(state, two())).toEqual({ state, lostAccount: false });
  });

  it('come back as they were: only the latest month', () => {
    const state = after(one({ limit: A_LIMIT }), ...ANSWERS, { type: 'latest-month', on: true });
    expect(roundTrip(state, one({ limit: A_LIMIT }))).toEqual({ state, lostAccount: false });
    // The person has upgraded since: there is no month to keep to.
    expect(roundTrip(state, one()).state.month).toBeNull();
  });

  it('come back as they were: a filled new-account form', () => {
    const state = after(one(), { type: 'new-account', section: 0 }, { type: 'bank', section: 0, bankId: 'HDFC', bank: HDFC },
      { type: 'edit', section: 0, patch: { newName: 'Salary', newType: 'CREDIT_CARD', newOpeningBalance: '10.50', newCreditLimit: '5000', newDueDate: '2026-12-05', amountOwed: '1,2', amountOwedSkipped: false } });
    expect(roundTrip(state, one())).toEqual({ state, lostAccount: false });
  });

  it('a new account the person chose stays new, one nobody chose is matched again', () => {
    const before = startCheck({ sections: [aSection(rows)], accounts: [] });
    expect(roundTrip(before, one()).state.sections[0]).toMatchObject({ accountChoice: 'existing', selectedAccountId: 'mine' });
    expect(roundTrip(after(before, { type: 'new-account', section: 0 }), one()).state.sections[0].accountChoice).toBe('new');
  });

  it('an account that is gone gives a fresh match and says so', () => {
    const state = after(one(), { type: 'choose-account', section: 0, accountId: 'other' }, { type: 'accept-different', section: 0, accepted: true });
    const back = withSavedAnswers(startCheck({ sections: [aSection(rows)], accounts: [mine] }), toSavedAnswers(state, 1), [mine], CATEGORIES);
    expect(back.lostAccount).toBe(true);
    expect(back.state.sections[0]).toMatchObject({ accountChoice: 'existing', selectedAccountId: 'mine', differentAccountAccepted: null });
  });

  it('a category that is gone goes back to the suggestion, except one the file named or when the list is not known', () => {
    const state = after(one(), { type: 'category', section: 0, index: 2, category: 'Removed' }, { type: 'category', section: 0, index: 1, category: 'From file' });
    expect(roundTrip(state, one()).state.sections[0].chosenCategory).toEqual(['Groceries', 'From file', 'Groceries', 'From file', 'Groceries']);
    expect(withSavedAnswers(one(), toSavedAnswers(state, 1), accounts, []).state.sections[0].chosenCategory[2]).toBe('Removed');
  });

  it('ignores a position past the end, an answer to a payment nobody asks about, and a missing account', () => {
    const saved = toSavedAnswers(one(), 1);
    saved.sections[0].rows = [
      { position: 99, include: false, decision: 'skip', category: 'Rent' }, { position: 2, include: null, decision: 'skip', category: null },
    ];
    expect(withSavedAnswers(one(), saved, accounts, CATEGORIES).state).toEqual(one());
    expect(withSavedAnswers(one(), { ...saved, sections: [] }, accounts, CATEGORIES).state).toEqual(one());
  });
});
