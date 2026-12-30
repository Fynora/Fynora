import { describe, expect, it } from 'vitest';
import type { Account } from '../types';
import { bankLine, datesLine, deleteLines, incompleteLabel, isOld, rowLine, sourceLine } from './accountWords';

const TODAY = '2026-12-29';
const account = (over: Partial<Account> = {}): Account => ({
  id: 'a1', name: 'Sample Savings', accountType: 'SAVINGS', balance: 5000, statementsCount: 0, transactionsCount: 0,
  balanceSource: 'STATEMENT', balanceAsOf: '2026-11-30', paymentsAfterBalance: 0, handTypedPayments: 0, ...over,
} as Account);
const typed = { balanceSource: 'TYPED', balanceAsOf: '2026-12-12' } as const;
const addedUp = { balanceSource: 'ADDED_UP', balanceAsOf: '2026-11-30', paymentsAfterBalance: null } as const;
const notKnown = { balanceSource: 'NOT_KNOWN', balanceAsOf: null, paymentsAfterBalance: null } as const;
const card = { accountType: 'CREDIT_CARD' } as const;

describe('rowLine', () => {
  it.each<[string, Partial<Account>, string]>([
    ['a statement', {}, 'On 30 Nov'],
    ['a statement and later payments', { paymentsAfterBalance: 2 }, '30 Nov + 2 after'],
    ['typed', typed, 'You entered, 12 Dec'],
    ['typed and a later payment', { ...typed, paymentsAfterBalance: 1 }, 'You entered, 12 Dec + 1 after'],
    ['worked out', addedUp, 'Worked out, 30 Nov'],
    ['worked out with no date', { ...addedUp, balanceAsOf: null }, 'Worked out'],
    ['not known', notKnown, 'Balance not known'],
    ['another year', { balanceAsOf: '2025-11-30' }, 'On 30 Nov 2025'],
    ['another year and later payments', { balanceAsOf: '2025-11-30', paymentsAfterBalance: 3 }, '30 Nov 2025 + 3 after'],
    ['an older server that says nothing', { balanceSource: undefined, balanceAsOf: undefined }, ''],
    ['a source without its date', { balanceAsOf: null }, ''],
  ])('%s', (_, over, text) => expect(rowLine(account(over), TODAY).text).toBe(text));

  it('writes September with three letters', () => {
    expect(rowLine(account({ balanceAsOf: '2026-09-30' }), TODAY).text).toBe('On 30 Sep');
  });

  it("shows a card's due date up to and on the day, never after it", () => {
    expect(rowLine(account({ ...card, dueDate: '2027-01-04' }), TODAY)).toEqual({ text: 'Pay by 4 Jan', old: false });
    expect(rowLine(account({ ...card, dueDate: TODAY }), TODAY).text).toBe('Pay by 29 Dec');
    expect(rowLine(account({ ...card, dueDate: '2026-12-28' }), TODAY).text).toBe('On 30 Nov');
    expect(rowLine(account({ dueDate: '2027-01-04' }), TODAY).text).toBe('On 30 Nov');
  });

  it('writes the year of a due date that is not next', () => {
    expect(rowLine(account({ ...card, dueDate: '2028-01-04' }), TODAY).text).toBe('Pay by 4 Jan 2028');
  });

  it('a card with nothing stated is not known, whatever its due date', () => {
    expect(rowLine(account({ ...card, ...notKnown, dueDate: '2027-01-04' }), TODAY).text).toBe('Amount owed not known');
  });

  it('is old after 45 days, not on the 45th', () => {
    expect(rowLine(account({ balanceAsOf: '2026-11-14' }), TODAY).old).toBe(false);
    expect(rowLine(account({ balanceAsOf: '2026-11-13' }), TODAY).old).toBe(true);
    expect(isOld(account({ ...card, balanceAsOf: '2026-11-13', dueDate: '2027-01-04' }), TODAY)).toBe(true);
    expect(rowLine(account(notKnown), TODAY).old).toBe(false);
    expect(rowLine(account({ balanceAsOf: '2027-01-31' }), TODAY).old).toBe(false);
  });
});

describe('bankLine', () => {
  const bank = (officialName: string | null) => ({ id: officialName ? 'SAMPLE' : 'OTHER', officialName }) as Account['bank'];
  it.each<[Partial<Account>, boolean, string]>([
    [{ bank: bank('Sample Bank'), accountNumberMasked: 'XXXX XXXX 4821' }, false, 'Sample Bank ••4821'],
    [{ bank: bank('Sample Bank'), accountNumberMasked: '00000000004821' }, false, 'Sample Bank ••4821'],
    [{ bank: bank('Sample Bank'), accountNumberMasked: 'XXXX' }, false, 'Sample Bank'],
    [{ bank: bank('Sample Bank'), accountNumberMasked: null }, false, 'Sample Bank'],
    [{ bank: bank(null) }, true, 'Bank not known'],
    [{ bank: bank(null), accountNumberMasked: 'XX2207' }, false, 'Other bank ••2207'],
    [{ bank: bank(null), accountType: 'WALLET' }, false, 'Wallet'],
  ])('%#', (over, asked, text) => expect(bankLine(account(over), asked)).toBe(text));
});

describe('sourceLine', () => {
  it.each<[Partial<Account>, string]>([
    [{}, 'From your statement of 30 Nov 2026'],
    [{ paymentsAfterBalance: 2 }, 'Your statement of 30 Nov 2026, plus 2 transactions after it'],
    [{ paymentsAfterBalance: 1 }, 'Your statement of 30 Nov 2026, plus 1 transaction after it'],
    [typed, 'You entered this on 12 Dec 2026'],
    [{ ...typed, paymentsAfterBalance: 2 }, 'You entered this on 12 Dec 2026, plus 2 transactions after it'],
    [addedUp, 'Worked out from your statements'],
    [notKnown, 'Balance not known'],
    [{ ...card, ...notKnown }, 'Amount owed not known'],
    [{ balanceSource: undefined, balanceAsOf: undefined }, ''],
  ])('%j', (over, text) => expect(sourceLine(account(over))).toBe(text));
});

describe('incompleteLabel', () => {
  it.each<[number, number, string | null]>([
    [1, 1, 'Incomplete: 1 account and 1 card not known'],
    [2, 0, 'Incomplete: 2 accounts not known'],
    [0, 3, 'Incomplete: 3 cards not known'],
    [0, 0, null],
  ])('%i and %i', (accounts, cards, text) => expect(incompleteLabel(accounts, cards)).toBe(text));
});

describe('datesLine', () => {
  it('gives the oldest and newest dates, and leaves out what is not known and investments', () => {
    const list = [
      account({ balanceAsOf: '2026-12-12' }), account({ balanceAsOf: '2026-11-30' }), account(notKnown),
      account({ accountType: 'INVESTMENT', balanceSource: null, balanceAsOf: null }),
    ];
    expect(datesLine(list, TODAY)).toEqual({
      recorded: 'Adds balances recorded between 30 November and 12 December 2026.', oldest: null, ending: "It isn't a live figure.",
    });
  });

  it('one date is said once, and two years are both written', () => {
    expect(datesLine([account(), account()], TODAY)?.recorded).toBe('Adds balances recorded on 30 November 2026.');
    expect(datesLine([account({ balanceAsOf: '2025-12-31' }), account({ balanceAsOf: '2026-12-01' })], TODAY)?.recorded)
      .toBe('Adds balances recorded between 31 December 2025 and 1 December 2026.');
  });

  it('names the oldest account once it is old', () => {
    const old = account({ id: 'old', balanceAsOf: '2026-10-31' });
    expect(datesLine([account(), old, account({ balanceAsOf: '2026-11-01' })], TODAY)).toMatchObject({ oldest: old, ending: 'is the oldest.' });
  });

  it('says nothing when no balance has a date', () => {
    expect(datesLine([], TODAY)).toBeNull();
    expect(datesLine([account(notKnown)], TODAY)).toBeNull();
  });
});

describe('deleteLines', () => {
  it('writes a large count as the rest of the page does', () => {
    expect(deleteLines(account({ transactionsCount: 1204 }), false)[0]).toContain('1,204 transactions');
  });
  it('says every line that is true', () => {
    expect(deleteLines(account({ balance: 45210.5, transactionsCount: 120, statementsCount: 3, handTypedPayments: 4 }), true)).toEqual([
      'Its 120 transactions leave your totals, budgets and reports, for past months too.',
      'Its ₹45,210.50 is no longer counted in your net worth here.',
      'Its 3 statements stay in Statement History for 7 days, to download.',
      "The 4 transactions you typed in are in no statement, so they can't be brought back.",
      'Any refunds or card payments matched with your other accounts lose that match.',
    ]);
  });

  it('counts of one read as one', () => {
    expect(deleteLines(account({ balance: 0, transactionsCount: 1, statementsCount: 1, handTypedPayments: 1 }), false)).toEqual([
      'Its transaction leaves your totals, budgets and reports, for past months too.',
      'Its statement stays in Statement History for 7 days, to download.',
      "The transaction you typed in is in no statement, so it can't be brought back.",
    ]);
  });

  it('leaves out every line that is not true', () => {
    expect(deleteLines(account({ balance: 0, handTypedPayments: null }), true)).toEqual([]);
    expect(deleteLines(account({ ...notKnown, balance: 7000 }), false)).toEqual([]);
  });

  it('a card that is owed on, and an overdrawn account, stop being taken off', () => {
    const taken = 'Its ₹500.00 is no longer taken off your net worth here.';
    const counted = 'Its ₹500.00 is no longer counted in your net worth here.';
    expect(deleteLines(account({ ...card, balance: 500 }), false)).toEqual([taken]);
    expect(deleteLines(account({ balance: -500 }), false)).toEqual([taken]);
    expect(deleteLines(account({ ...card, balance: -500 }), false)).toEqual([counted]);
  });
});
