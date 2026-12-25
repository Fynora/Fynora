import { doneCountsLine, doneLines, statementMonthOf } from './importDone';
import type { LookAtRow } from './insightsFeed';
import type { PeopleSuggestion, RecurringItem } from '../api/endpoints';

const card: LookAtRow = {
  key: 'CARD_STATEMENT_MISSING|2026-09', saved: false,
  kind: 'card-statement', month: '2026-09', total: 4200, count: 2, cardName: 'Sample Card', cardLast4: '0002',
  ackKind: 'CARD_STATEMENT_MISSING', ackItemKey: '2026-09',
};
const recurring: LookAtRow = {
  key: 'NEW_RECURRING|sample gym', saved: false,
  kind: 'new-recurring',
  item: { merchant: 'Sample Gym', label: 'Monthly', averageAmount: 999, occurrences: 3, lastDate: '2026-09-03', nextEstimate: '2026-10-03' } as RecurringItem,
};
const changed: LookAtRow = {
  key: 'AMOUNT_CHANGED|sample tv', saved: false,
  kind: 'amount-changed', merchant: 'Sample Tv', category: 'Subscriptions', latestAmount: 649, latestDate: '2026-09-05',
  ackKind: 'AMOUNT_CHANGED', ackItemKey: 'Sample Tv',
};
const charge: LookAtRow = {
  key: 'BANK_CHARGE|x', saved: false, kind: 'finding', finding: 'bank-charge', title: 'Your bank took ₹590 in charges.',
  detail: 'A low balance fee, on 12 September.', accountName: null, payments: [], ackKind: 'BANK_CHARGE', ackItemKey: 'x',
};
const people: LookAtRow = { key: 'SHARE_CHECK|t-1', saved: false, kind: 'people', item: { kind: 'SHARE_OF_BILL' } as unknown as PeopleSuggestion };

describe('doneLines', () => {
  it('words a card bill with no card statement', () => {
    expect(doneLines([card])[0]).toMatchObject({
      kind: 'card-statement',
      title: 'Card statement missing for September 2026',
      detail: 'You paid ₹4,200 toward your Sample Card ending 0002',
    });
  });

  it('words a new repeating payment', () => {
    expect(doneLines([recurring])[0]).toMatchObject({
      title: 'New repeating payment: Sample Gym', detail: 'About ₹999 each time',
    });
  });

  it('words a changed amount', () => {
    expect(doneLines([changed])[0]).toMatchObject({ title: 'Amount changed: Sample Tv', detail: 'Now ₹649' });
  });

  it("gives a finding the server's own words", () => {
    expect(doneLines([charge])[0]).toMatchObject({
      title: 'Your bank took ₹590 in charges.', detail: 'A low balance fee, on 12 September.',
    });
  });

  it('leaves out people rows and keeps three, in order', () => {
    const lines = doneLines([people, charge, changed, recurring, card]);
    expect(lines.map((l) => l.kind)).toEqual(['finding', 'amount-changed', 'new-recurring']);
    expect(new Set(lines.map((l) => l.key)).size).toBe(3);
  });
});

describe('doneCountsLine', () => {
  it('names only the counts that are not zero', () => {
    expect(doneCountsLine(1, 0, 0)).toBe('1 left out');
    expect(doneCountsLine(2, 1, 0)).toBe('2 left out · 1 marked as a duplicate');
    expect(doneCountsLine(0, 3, 0)).toBe('3 marked as duplicates');
    expect(doneCountsLine(0, 0, 0)).toBeNull();
  });

  it('tells payments already in Fynora apart from rows the person left out', () => {
    expect(doneCountsLine(2, 0, 2)).toBe('2 already in Fynora, skipped');
    expect(doneCountsLine(5, 0, 2)).toBe('2 already in Fynora, skipped · 3 left out');
  });

  it('never claims more were already there than the server says were left out', () =>
    expect(doneCountsLine(1, 0, 4)).toBe('1 already in Fynora, skipped'));
});

describe('statementMonthOf', () => {
  it('is the month of the statement end', () => {
    expect(statementMonthOf('2026-09-30')).toBe('2026-09');
    expect(statementMonthOf(null)).toBeNull();
  });
});
