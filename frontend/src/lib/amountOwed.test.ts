import { describe, expect, it } from 'vitest';
import { amountOwedToSend, isBalanceUnknown, leftOutNote, readAmountOwed, readBalance, shouldAskAmountOwed } from './amountOwed';

describe('isBalanceUnknown', () => {
  it('goes by where the server says the balance comes from', () => {
    expect(isBalanceUnknown({ accountType: 'SAVINGS', balanceSource: 'NOT_KNOWN' })).toBe(true);
    expect(isBalanceUnknown({ accountType: 'WALLET', balanceSource: 'NOT_KNOWN' })).toBe(true);
    for (const balanceSource of ['STATEMENT', 'TYPED', 'ADDED_UP']) {
      expect(isBalanceUnknown({ accountType: 'SAVINGS', balanceSource })).toBe(false);
    }
  });

  it('goes by the older flag from a server that does not say', () => {
    expect(isBalanceUnknown({ accountType: 'CREDIT_CARD', amountOwedKnown: false })).toBe(true);
    expect(isBalanceUnknown({ accountType: 'CREDIT_CARD', amountOwedKnown: true })).toBe(false);
    expect(isBalanceUnknown({ accountType: 'SAVINGS', balanceSource: null })).toBe(false);
  });

  it('never for an investment: its value is typed on its own page', () => {
    expect(isBalanceUnknown({ accountType: 'INVESTMENT', balanceSource: null, amountOwedKnown: false })).toBe(false);
  });
});

describe('leftOutNote', () => {
  it.each<[number | undefined, number | undefined, string | null]>([
    [0, 1, "Leaves out 1 card whose amount owed isn't known."],
    [0, 2, "Leaves out 2 cards whose amount owed isn't known."],
    [undefined, 2, "Leaves out 2 cards whose amount owed isn't known."],
    [1, 0, "Leaves out 1 account whose balance isn't known."],
    [3, undefined, "Leaves out 3 accounts whose balance isn't known."],
    [1, 1, "Leaves out 1 account and 1 card whose balance isn't known."],
    [2, 3, "Leaves out 2 accounts and 3 cards whose balance isn't known."],
    [0, 0, null],
    [undefined, undefined, null],
  ])('%s accounts and %s cards', (accounts, cards, note) => expect(leftOutNote(accounts, cards)).toBe(note));
});

describe('readBalance', () => {
  it.each([['1,00,396.53', 100396.53], ['-500', -500], ['−1,250.50', -1250.5], [' - 40 ', -40], ['0', 0], ['-0', 0]])(
    '%s is read', (typed, value) => expect(readBalance(typed)).toEqual({ state: 'valid', value }));
  it.each(['12,50', '--5', '5-', '-', 'abc', '1.234', '-9999999999999'])(
    '%s is refused', (typed) => expect(readBalance(typed)).toEqual({ state: 'invalid' }));
  it('blank is blank', () => expect(readBalance('  ')).toEqual({ state: 'blank' }));
});

describe('shouldAskAmountOwed', () => {
  const base = { closingBalance: null, existing: null, newType: null, newOpeningBalance: null };

  it('asks for an existing card nothing has stated a figure for', () => {
    expect(shouldAskAmountOwed({ ...base, existing: { accountType: 'CREDIT_CARD', balanceStated: false } })).toBe(true);
  });

  it('does not ask for an existing card with a stated figure', () => {
    expect(shouldAskAmountOwed({ ...base, existing: { accountType: 'CREDIT_CARD', balanceStated: true } })).toBe(false);
  });

  it('does not ask when the server did not say (an older server)', () => {
    expect(shouldAskAmountOwed({ ...base, existing: { accountType: 'CREDIT_CARD' } })).toBe(false);
  });

  it('asks for a new card with no opening balance entered', () => {
    expect(shouldAskAmountOwed({ ...base, newType: 'CREDIT_CARD', newOpeningBalance: '' })).toBe(true);
    expect(shouldAskAmountOwed({ ...base, newType: 'CREDIT_CARD', newOpeningBalance: '   ' })).toBe(true);
    expect(shouldAskAmountOwed({ ...base, newType: 'CREDIT_CARD', newOpeningBalance: null })).toBe(true);
  });

  it('does not ask for a new card with an opening balance entered', () => {
    expect(shouldAskAmountOwed({ ...base, newType: 'CREDIT_CARD', newOpeningBalance: '5000' })).toBe(false);
  });

  it('never asks when the statement gives a closing balance', () => {
    expect(shouldAskAmountOwed({ ...base, closingBalance: 8000, existing: { accountType: 'CREDIT_CARD', balanceStated: false } })).toBe(false);
    expect(shouldAskAmountOwed({ ...base, closingBalance: 0, newType: 'CREDIT_CARD', newOpeningBalance: '' })).toBe(false);
  });

  it('never asks for anything but a card', () => {
    expect(shouldAskAmountOwed({ ...base, existing: { accountType: 'SAVINGS', balanceStated: false } })).toBe(false);
    expect(shouldAskAmountOwed({ ...base, newType: 'SAVINGS', newOpeningBalance: '' })).toBe(false);
  });
});

describe('readAmountOwed', () => {
  it('reads blank, a valid amount, zero and invalid input', () => {
    expect(readAmountOwed('')).toEqual({ state: 'blank' });
    expect(readAmountOwed('  ')).toEqual({ state: 'blank' });
    expect(readAmountOwed('12345.67')).toEqual({ state: 'valid', value: 12345.67 });
    expect(readAmountOwed('1,00,396.53')).toEqual({ state: 'valid', value: 100396.53 });
    expect(readAmountOwed('0')).toEqual({ state: 'valid', value: 0 });
    expect(readAmountOwed('-1')).toEqual({ state: 'invalid' });
    expect(readAmountOwed('12abc')).toEqual({ state: 'invalid' });
    expect(readAmountOwed('10.001')).toEqual({ state: 'invalid' });
    expect(readAmountOwed('1000000000000')).toEqual({ state: 'invalid' });
  });

  it('accepts commas only as digit grouping, never as a decimal mark', () => {
    // A keyboard that types "," for the decimal point would otherwise turn 12.50 into 1,250.
    expect(readAmountOwed('12,50')).toEqual({ state: 'invalid' });
    expect(readAmountOwed('1,2')).toEqual({ state: 'invalid' });
    expect(readAmountOwed('100,5')).toEqual({ state: 'invalid' });
    expect(readAmountOwed('1,00,0')).toEqual({ state: 'invalid' });
    expect(readAmountOwed(',500')).toEqual({ state: 'invalid' });
    // Indian and international grouping both read.
    expect(readAmountOwed('1,000')).toEqual({ state: 'valid', value: 1000 });
    expect(readAmountOwed('12,345.67')).toEqual({ state: 'valid', value: 12345.67 });
    expect(readAmountOwed('1,00,396.53')).toEqual({ state: 'valid', value: 100396.53 });
    expect(readAmountOwed('10,00,000')).toEqual({ state: 'valid', value: 1000000 });
    expect(readAmountOwed('1,000,000')).toEqual({ state: 'valid', value: 1000000 });
  });
});

describe('amountOwedToSend', () => {
  it('sends the amount only when asked, answered and not skipped', () => {
    expect(amountOwedToSend(true, '12345.67', false)).toBe(12345.67);
    expect(amountOwedToSend(true, '0', false)).toBe(0);
    expect(amountOwedToSend(true, '12345.67', true)).toBeUndefined();
    expect(amountOwedToSend(true, '', false)).toBeUndefined();
    expect(amountOwedToSend(false, '12345.67', false)).toBeUndefined();
    expect(amountOwedToSend(true, 'abc', false)).toBeUndefined();
  });
});
