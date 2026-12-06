import { describe, expect, it } from 'vitest';
import { payoffLine, tagPayoffLine } from './quickSortPayoff';

const money = (n: number) => '₹' + n;

describe('payoffLine', () => {
  it('names the count, the money and that the payee is remembered', () => {
    expect(payoffLine({ filed: 3, amount: 2400, remembered: true }, 'Food', 'Swiggy', money))
      .toBe('✓ Food · 3 payments filed (₹2400). Fynora will remember this for Swiggy.');
  });

  it('says "1 payment" for one', () => {
    expect(payoffLine({ filed: 1, amount: 450, remembered: true }, 'Food', 'Swiggy', money))
      .toBe('✓ Food · 1 payment filed (₹450). Fynora will remember this for Swiggy.');
  });

  it('promises nothing when the payee was not remembered', () => {
    expect(payoffLine({ filed: 1, amount: 450, remembered: false }, 'Food', 'Swiggy', money))
      .toBe('✓ Filed as Food.');
  });

  it('falls back when an older server sends only the count', () => {
    expect(payoffLine({ filed: 3 }, 'Food', 'Swiggy', money)).toBe('✓ Filed as Food.');
  });
});

describe('tagPayoffLine', () => {
  it('names the tag, the count, the category and the money for a service tag', () => {
    expect(tagPayoffLine({ filed: 3, amount: 1500, categoryName: 'Household help' }, 'Cook', 'Sample Cook', money))
      .toBe('✓ Sample Cook saved as your Cook. 3 payments filed as Household help (₹1500).');
  });

  it('says "1 payment" for one', () => {
    expect(tagPayoffLine({ filed: 1, amount: 300, categoryName: 'Household help' }, 'Maid', 'Sample Cook', money))
      .toBe('✓ Sample Cook saved as your Maid. 1 payment filed as Household help (₹300).');
  });

  it('names only the tag when nothing was filed', () => {
    expect(tagPayoffLine({ filed: 0, amount: 0, categoryName: null }, 'Relative', 'Sample Cook', money))
      .toBe('✓ Sample Cook saved as your Relative.');
    expect(tagPayoffLine({ filed: 0, amount: 0, categoryName: 'Rent' }, 'Landlord', 'Sample Cook', money))
      .toBe('✓ Sample Cook saved as your Landlord.');
  });
});
