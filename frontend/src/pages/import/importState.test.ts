import { describe, expect, it } from 'vitest';
import { A_LIMIT, HDFC, ICICI, OTHER, aDuplicate, anAccount, aRow, aSection } from '../../test/importData';
import type { ReimportNavState } from '../../lib/importNavState';
import type { StagedAccountSection } from '../../types';
import {
  checkReducer, firstBlocker, holderClaimAvailable, openQuestions, sectionToSend, shownRows, startCheck, toAdd, type CheckAction, type CheckState,
} from './importState';

const mine = anAccount('mine', { accountNumberMasked: 'XX4821' });
const start = (rows: StagedAccountSection['rows'], over: Partial<Parameters<typeof startCheck>[0]> = {}) =>
  startCheck({ sections: [aSection(rows)], accounts: [mine], ...over });
const after = (state: CheckState, ...actions: CheckAction[]) => actions.reduce(checkReducer, state);

const TWO_MONTHS = [
  aRow('OCT SHOP', { date: '2026-10-05', amount: 10 }), aDuplicate('OCT TWICE', { date: '2026-10-31', amount: 20 }),
  aRow('NOV SHOP', { date: '2026-11-01', amount: 30 }), aDuplicate('NOV TWICE', { date: '2026-11-30', amount: 40 }),
];

describe('the opening balance of a card whose type could not be read', () => {
  const CARD = [aRow('Shop', { amount: 6240.5 }), aRow('Bill paid', { amount: 4000, type: 'INCOME' })];
  const unknown = () => startCheck({
    sections: [aSection(CARD, { openingBalance: null, totalAmountDue: 6240.5, suggestedAccountType: 'SAVINGS' })], accounts: [],
  });
  const pick = (newType: 'CREDIT_CARD' | 'SAVINGS'): CheckAction => ({ type: 'edit', section: 0, patch: { newType } });
  const opening = (s: CheckState) => s.sections[0].newOpeningBalance;

  it('is worked out from the total due once the person says it is a card, and goes when it is not', () => {
    expect(opening(unknown())).toBe('');
    const card = after(unknown(), pick('CREDIT_CARD'));
    expect(opening(card)).toBe('4000');
    expect(opening(after(card, pick('SAVINGS')))).toBe('');
  });

  it('never replaces what the person typed', () => {
    const typed: CheckAction = { type: 'edit', section: 0, patch: { newOpeningBalance: '50' } };
    expect(opening(after(unknown(), typed, pick('CREDIT_CARD')))).toBe('50');
    expect(opening(after(unknown(), pick('CREDIT_CARD'), typed, pick('SAVINGS')))).toBe('50');
  });
});

describe('answers and ticks', () => {
  it('an unanswered duplicate is not counted in toAdd', () => {
    const state = start([aRow('A'), aDuplicate('B')]);
    expect(toAdd(state)).toEqual({ count: 1, out: 100, in: 0 });
    expect(openQuestions(state, 0)).toBe(1);
  });

  it('ticking a duplicate answers "different, add it"; unticking it answers "same, leave it out"', () => {
    const ticked = after(start([aDuplicate('A')]), { type: 'tick', section: 0, index: 0, include: true });
    expect(ticked.sections[0].review).toEqual({ included: [true], decisions: ['import'] });
    const unticked = after(ticked, { type: 'tick', section: 0, index: 0, include: false });
    expect(unticked.sections[0].review).toEqual({ included: [false], decisions: ['skip'] });
  });

  it('undoing an answer asks again', () => {
    const state = after(start([aDuplicate('A')]),
      { type: 'decide', section: 0, index: 0, decision: 'import' }, { type: 'decide', section: 0, index: 0, decision: 'unresolved' });
    expect(state.sections[0].review).toEqual({ included: [false], decisions: ['unresolved'] });
    expect(openQuestions(state, 0)).toBe(1);
  });

  it('answering one account changes nothing in the other', () => {
    const state = startCheck({ sections: [aSection([aDuplicate('A')]), aSection([aDuplicate('A')])], accounts: [] });
    const next = after(state, { type: 'decide', section: 1, index: 0, decision: 'skip' }, { type: 'category', section: 1, index: 0, category: 'Rent' });
    expect(next.sections[0]).toBe(state.sections[0]);
    expect(next.sections[1].review.decisions).toEqual(['skip']);
    expect(next.sections[1].chosenCategory).toEqual(['Rent']);
  });

  it('toAdd adds paise exactly, money in apart from money out', () => {
    const state = start([aRow('A', { amount: 0.1 }), aRow('B', { amount: 0.2 }), aRow('C', { amount: 1.1, type: 'INCOME' }), aRow('D', { amount: 2.2, type: 'INCOME' })]);
    expect(toAdd(state)).toEqual({ count: 4, out: 0.3, in: 3.3 });
  });
});

describe('only the latest month', () => {
  const limited = () => start(TWO_MONTHS, { limit: A_LIMIT });
  const only: CheckAction = { type: 'latest-month', on: true };
  const undo: CheckAction = { type: 'latest-month', on: false };

  it('October duplicates are not asked, not counted, and sent unticked', () => {
    const state = after(limited(), only);
    expect(shownRows(state, 0)).toEqual([2, 3]);
    expect(openQuestions(state, 0)).toBe(1);
    expect(toAdd(state)).toEqual({ count: 1, out: 30, in: 0 });
    expect(sectionToSend(state, 0).review.included).toEqual([false, false, true, false]);
  });

  it('a duplicate answered "add" in October before the choice is still added after Undo', () => {
    const before = after(limited(), { type: 'decide', section: 0, index: 1, decision: 'import' });
    const state = after(before, only);
    expect(sectionToSend(state, 0).review.included[1]).toBe(false);
    expect(after(state, undo)).toEqual(before);
  });

  it('a duplicate answered in November after the choice keeps its answer after Undo', () => {
    const state = after(limited(), only, { type: 'decide', section: 0, index: 3, decision: 'import' }, { type: 'tick', section: 0, index: 2, include: false }, undo);
    expect(state.sections[0].review).toEqual({ included: [true, false, false, true], decisions: ['import', 'unresolved', 'import', 'import'] });
  });

  it('answering all of them answers only what is shown', () => {
    const state = after(limited(), only, { type: 'decide-all', section: 0, decision: 'import' });
    expect(state.sections[0].review.decisions).toEqual(['import', 'unresolved', 'import', 'import']);
  });

  it('so does applying one answer to similar payments', () => {
    const rows = [aDuplicate('SAME', { date: '2026-10-05' }), aDuplicate('SAME'), aDuplicate('SAME', { date: '2026-11-20' })];
    const state = after(start(rows, { limit: A_LIMIT }), only,
      { type: 'decide', section: 0, index: 1, decision: 'skip' }, { type: 'apply-to-similar', section: 0, index: 1 });
    expect(state.sections[0].review.decisions).toEqual(['unresolved', 'skip', 'skip']);
  });

  it('is not on offer without a month, or with several accounts', () => {
    const noMonth = start(TWO_MONTHS, { limit: { ...A_LIMIT, latestMonthFrom: null, latestMonthTo: null } });
    expect(after(noMonth, only).month).toBeNull();
    const two = startCheck({ sections: [aSection(TWO_MONTHS), aSection(TWO_MONTHS)], accounts: [], limit: A_LIMIT });
    expect(after(two, only).month).toBeNull();
  });
});

describe('the account', () => {
  const icici = anAccount('icici', { bank: ICICI });
  const kotak = anAccount('kotak', { bank: { ...ICICI, id: 'KOTAK' } });
  const accounts = [mine, icici, kotak];

  it('one that conflicts blocks until accepted, and choosing another asks again', () => {
    let state = after(start([aRow('A')], { accounts }), { type: 'choose-account', section: 0, accountId: 'icici' });
    expect(firstBlocker(state, accounts)).toEqual({ kind: 'account', section: 0 });
    state = after(state, { type: 'accept-different', section: 0, accepted: true });
    expect(firstBlocker(state, accounts)).toBeNull();
    state = after(state, { type: 'choose-account', section: 0, accountId: 'kotak' });
    expect(firstBlocker(state, accounts)).toEqual({ kind: 'account', section: 0 });
    state = after(state, { type: 'choose-account', section: 0, accountId: 'icici' });
    expect(firstBlocker(state, accounts)).toEqual({ kind: 'account', section: 0 });
  });

  it('blocks when none is chosen, when the chosen one is gone, and when they could not be loaded', () => {
    const state = start([aRow('A')]);
    expect(firstBlocker(state, [mine])).toBeNull();
    expect(firstBlocker(state, [])).toEqual({ kind: 'account', section: 0 });
    expect(firstBlocker(state, null)).toEqual({ kind: 'account', section: 0 });
    expect(firstBlocker(after(state, { type: 'choose-account', section: 0, accountId: '' }), [mine])).toEqual({ kind: 'account', section: 0 });
  });

  it('a new one needs a bank, and takes its name from it until the person types one', () => {
    let state = startCheck({ sections: [aSection([aRow('A')], { bank: OTHER, bankSource: 'NONE', suggestedName: 'Bank Statement Import' })], accounts: [] });
    expect(firstBlocker(state, [])).toEqual({ kind: 'bank', section: 0 });
    state = after(state, { type: 'bank', section: 0, bankId: 'HDFC', bank: HDFC });
    expect(firstBlocker(state, [])).toBeNull();
    expect(state.sections[0].newName).toBe('HDFC Bank');
    state = after(state, { type: 'edit', section: 0, patch: { newName: 'Salary' } }, { type: 'bank', section: 0, bankId: 'ICICI', bank: ICICI });
    expect(state.sections[0].newName).toBe('Salary');
  });

  it('takes its place from accounts that loaded late, keeping the answers given meanwhile', () => {
    const rows = [aDuplicate('A'), aRow('B')];
    const early = after(start(rows, { accounts: [] }), { type: 'decide', section: 0, index: 0, decision: 'skip' }, { type: 'category', section: 0, index: 1, category: 'Rent' });
    expect(early.sections[0].accountChoice).toBe('new');
    const state = after(early, { type: 'accounts-from', sections: start(rows).sections });
    expect(state.sections[0]).toMatchObject({ accountChoice: 'existing', selectedAccountId: 'mine', chosenCategory: ['Groceries', 'Rent'] });
    expect(state.sections[0].review.decisions).toEqual(['skip', 'import']);
  });

  it('is not taken back by accounts that load late once the person has chosen', () => {
    const early = after(start([aRow('A')], { accounts: [] }), { type: 'new-account', section: 0 });
    expect(after(early, { type: 'accounts-from', sections: start([aRow('A')]).sections }).sections[0].accountChoice).toBe('new');
    const owed = after(start([aRow('A')], { accounts: [] }), { type: 'edit', section: 0, patch: { amountOwed: '10' } });
    expect(after(owed, { type: 'accounts-from', sections: start([aRow('A')]).sections }).sections[0].accountChoice).toBe('existing');
  });

  it('"This is my account" is offered only when no name was read and none is saved', () => {
    const state = start([aRow('A')]);
    expect(holderClaimAvailable(state, [mine], 'Test Person')).toBe(true);
    expect(holderClaimAvailable(state, [mine], null)).toBe(false);
    expect(holderClaimAvailable(state, [{ ...mine, accountHolderName: 'Someone' }], 'Test Person')).toBe(false);
    expect(holderClaimAvailable(startCheck({ sections: [aSection([], { accountHolderName: 'Test Person' })], accounts: [mine] }), [mine], 'Test Person')).toBe(false);
    expect(holderClaimAvailable(startCheck({ sections: [aSection([]), aSection([])], accounts: [mine] }), [mine], 'Test Person')).toBe(false);
  });
});

describe('what stops Add', () => {
  const card = { suggestedAccountType: 'CREDIT_CARD' as const, openingBalance: null, closingBalance: null, bank: OTHER, bankSource: 'NONE' as const };

  it('comes in this order: month, duplicates, account, bank, amount-owed, nothing', () => {
    const accounts = [anAccount('other', { bank: ICICI })];
    let state = startCheck({ sections: [aSection([aDuplicate('A'), aDuplicate('B')], card)], accounts: [], limit: A_LIMIT });
    state = after(state, { type: 'edit', section: 0, patch: { amountOwed: 'abc' } }, { type: 'choose-account', section: 0, accountId: '' });
    const kinds: string[] = [];
    const next = (...actions: CheckAction[]) => {
      const found = firstBlocker(state, accounts);
      kinds.push(found ? `${found.kind}${found.count ? ` ${found.count}` : ''}` : 'none');
      state = after(state, ...actions);
    };
    next({ type: 'override-limit' });
    next({ type: 'decide-all', section: 0, decision: 'skip' });
    next({ type: 'new-account', section: 0 });
    next({ type: 'bank', section: 0, bankId: 'OTHER', bank: null });
    next({ type: 'edit', section: 0, patch: { amountOwed: '1,250.50' } });
    next({ type: 'tick', section: 0, index: 0, include: true });
    next();
    expect(kinds).toEqual(['month', 'duplicates 2', 'account', 'bank', 'amount-owed', 'nothing', 'none']);
  });

  it('with two accounts it names the section, and one empty section does not block', () => {
    let state = startCheck({ sections: [aSection([aRow('A')]), aSection([aDuplicate('B'), aDuplicate('C')])], accounts: [mine] });
    expect(firstBlocker(state, [mine])).toEqual({ kind: 'duplicates', section: 1, count: 2 });
    state = after(state, { type: 'decide-all', section: 1, decision: 'skip' });
    expect(firstBlocker(state, [mine])).toBeNull();
    state = after(state, { type: 'tick', section: 0, index: 0, include: false });
    expect(firstBlocker(state, [mine])).toEqual({ kind: 'nothing', section: 0 });
  });

  it('a limit with no month to offer blocks until the person says they have upgraded', () => {
    const state = start([aRow('A')], { limit: { ...A_LIMIT, latestMonthFrom: null, latestMonthTo: null } });
    expect(firstBlocker(state, [mine])).toEqual({ kind: 'month', section: 0 });
    expect(firstBlocker(after(state, { type: 'override-limit' }), [mine])).toBeNull();
  });

  it('importing again never waits for a month, a bank or an account', () => {
    const reimport = { kind: 'reimport', reimportId: 'r', accountId: 'gone', accountName: 'Old' } as ReimportNavState;
    const state = startCheck({ sections: [aSection([aRow('A'), aDuplicate('B')], card)], accounts: [], limit: A_LIMIT, reimport });
    expect(state.sections[0]).toMatchObject({ accountChoice: 'existing', selectedAccountId: 'gone' });
    expect(firstBlocker(state, null)).toEqual({ kind: 'duplicates', section: 0, count: 1 });
    expect(firstBlocker(after(state, { type: 'decide', section: 0, index: 1, decision: 'skip' }), null)).toBeNull();
  });
});
