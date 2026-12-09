import { describe, it, expect } from 'vitest';
import { cashDirection, peopleLineLabel } from './withPeople';

describe('peopleLineLabel', () => {
  it('names every line the server sends', () => {
    expect(peopleLineLabel('LENT')).toBe('Lent');
    expect(peopleLineLabel('SPLIT_OWED')).toBe('Split parts still owed');
    // Settled covers paid, cash and let go on the person's page, not only paid.
    expect(peopleLineLabel('SPLIT_SETTLED')).toBe('Split parts settled');
    expect(peopleLineLabel('NOT_ANSWERED')).toBe('Not answered yet');
    expect(peopleLineLabel('LET_GO')).toBe('Let go (counted in your spending)');
    expect(peopleLineLabel('CASH')).toBe('Settled in cash (not bank money)');
  });

  it('reads a kind it does not know as Other', () => {
    expect(peopleLineLabel('SOMETHING_NEW')).toBe('Other');
  });
});

describe('cashDirection', () => {
  it('says who paid', () => {
    expect(cashDirection(true)).toBe('You paid them');
    expect(cashDirection(false)).toBe('They paid you');
    expect(cashDirection(null)).toBe('They paid you');
  });
});
