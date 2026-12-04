import { describe, expect, it } from 'vitest';
import { divideByParts, divideEqually, exactRupees, partsFit } from './splitMath';

// The same cases as the server's BillSplitServiceTest#divide: the apps preview what Save will store.
describe('divideByParts', () => {
  it.each([
    [1000, [1, 1], 1, [333.33, 333.33], 333.34],
    [3000, [1, 1], 2, [750, 750], 1500],
    [100, [1, 1, 1, 1, 1, 1], 1, [14.28, 14.28, 14.28, 14.28, 14.28, 14.28], 14.32],
    [0.05, [1, 1], 1, [0.01, 0.01], 0.03],
    [999.99, [2, 1], 0, [666.66, 333.33], 0],
    [1200, [3], 1, [900], 300],
  ])('%s among %j with yours %s', (total, parts, yours, each, rest) => {
    expect(divideByParts(total, parts, yours)).toEqual({ each, yours: rest });
  });

  it('gives nothing to share with no parts at all', () => {
    expect(divideByParts(1000, [0], 0)).toEqual({ each: [0], yours: 1000 });
  });
});

describe('divideEqually', () => {
  it('is everyone one part, the user included', () => {
    expect(divideEqually(1000, 2)).toEqual({ each: [333.33, 333.33], yours: 333.34 });
  });

  it('with no one else leaves it all the user\'s', () => {
    expect(divideEqually(500, 0)).toEqual({ each: [], yours: 500 });
  });
});

describe('partsFit', () => {
  it('fits at exactly the bill, to the paisa', () => {
    expect(partsFit(3000, [1000.1, 1999.9])).toEqual({ total: 3000, over: 0, yours: 0 });
  });

  it('says how much over', () => {
    expect(partsFit(3000, [2000, 1200])).toEqual({ total: 3200, over: 200, yours: 0 });
  });

  it('leaves the rest as the user\'s', () => {
    expect(partsFit(3000, [1000, 0.01])).toEqual({ total: 1000.01, over: 0, yours: 1999.99 });
  });
});

describe('exactRupees', () => {
  it.each([
    [1000, '₹1,000'],
    [100000, '₹1,00,000'],
    [1000.5, '₹1,000.50'],
    [333.33, '₹333.33'],
    [0.01, '₹0.01'],
  ])('%s reads %s', (n, text) => {
    expect(exactRupees(n)).toBe(text);
  });
});
