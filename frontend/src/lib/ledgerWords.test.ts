import { expect, it } from 'vitest';
import { amountName, filterNames } from './ledgerWords';

it('names the amounts chosen, with paise only when they were typed', () => {
  expect(amountName({})).toBeNull();
  expect(amountName({ amountMin: 0, amountMax: 5000 })).toBe('₹0 to ₹5,000');
  expect(amountName({ amountMin: 450.5 })).toBe('₹450.50 or more');
  expect(amountName({ amountMax: 100000 })).toBe('Up to ₹1,00,000');
  expect(amountName({ amountMin: 5, amountMax: 5 })).toBe('₹5');
});

it('names every filter that is on, and none that is off', () => {
  const period = { kind: 'all' } as const;
  expect(filterNames({ period, q: 'tea', sortOpen: true }, {})).toEqual([]);
  expect(filterNames({ period, sortOpen: false, categoryId: 'c', accountId: 'a', type: 'INCOME', status: 'SUPERSEDED', needsReview: true, international: false, amountMin: 0, payeeOf: 'p' },
    { category: 'Food', account: 'Sample Savings', payee: 'Payments to Sample Shop' }).map((f) => f.name))
    .toEqual(['Payments to Sample Shop', 'Sample Savings', 'Food', 'Money in', 'Replaced', 'Check category', 'Domestic', '₹0 or more']);
  expect(filterNames({ period, sortOpen: false, categoryId: 'c', accountId: 'a', personOf: 'p' }, {}).map((f) => f.name))
    .toEqual(["One person's payments", 'One account', 'One category']);
});
