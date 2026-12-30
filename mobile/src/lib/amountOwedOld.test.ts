import { isAmountOwedUnknown, unknownCardsNote } from './amountOwedOld';

describe('isAmountOwedUnknown', () => {
  it('is true only for a card the server says is not known', () => {
    expect(isAmountOwedUnknown({ accountType: 'CREDIT_CARD', amountOwedKnown: false })).toBe(true);
    expect(isAmountOwedUnknown({ accountType: 'CREDIT_CARD', amountOwedKnown: true })).toBe(false);
    expect(isAmountOwedUnknown({ accountType: 'CREDIT_CARD' })).toBe(false);
    expect(isAmountOwedUnknown({ accountType: 'SAVINGS', amountOwedKnown: false })).toBe(false);
  });
});

describe('unknownCardsNote', () => {
  it('says how many cards a total leaves out, and nothing when none', () => {
    expect(unknownCardsNote(1)).toBe("Leaves out 1 card whose amount owed isn't known.");
    expect(unknownCardsNote(2)).toBe("Leaves out 2 cards whose amount owed isn't known.");
    expect(unknownCardsNote(0)).toBeNull();
    expect(unknownCardsNote(undefined)).toBeNull();
  });
});
