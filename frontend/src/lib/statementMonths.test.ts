import { describe, expect, it } from 'vitest';
import { accountMonths, longMonth, monthsLine, qualifiesForMonths } from './statementMonths';

const TODAY = '2026-12-27';
const printed = (periodStart: string, periodEnd: string) => ({ periodStart, periodEnd, approximate: false });
const roughly = (periodStart: string, periodEnd: string) => ({ periodStart, periodEnd, approximate: true });
const chips = (segments: Parameters<typeof accountMonths>[0], today = TODAY) =>
  accountMonths(segments, today).chips.map((c) => `${c.month} ${c.state}`);

describe('accountMonths, for statements that print their dates', () => {
  it('a whole month is added, and the next one is not due until a month after it ended', () => {
    const nov = [printed('2026-11-01', '2026-11-30')];
    expect(chips(nov)).toEqual(['2026-11 added']);
    expect(chips(nov, '2026-12-29')).toEqual(['2026-11 added']);
    expect(chips(nov, '2026-12-30')).toEqual(['2026-11 added', '2026-12 next']);
  });

  it('a card statement from the middle of one month to the middle of the next covers part of each', () => {
    const first = printed('2026-11-15', '2026-12-14');
    expect(chips([first])).toEqual(['2026-11 partly', '2026-12 partly']);
    expect(chips([first, printed('2026-12-15', '2027-01-14')], '2027-01-20'))
      .toEqual(['2026-11 partly', '2026-12 added', '2027-01 partly']);
  });

  it('a month between two statements with no day covered is missing', () => {
    const months = accountMonths([printed('2026-09-01', '2026-09-30'), printed('2026-11-01', '2026-11-30')], TODAY);
    expect(months.chips.map((c) => c.state)).toEqual(['added', 'missing', 'added']);
    expect(months.missing).toEqual(['2026-10']);
    expect(months.addedUpTo).toBe('2026-11-30');
  });

  it('one day short is partly, not added', () => {
    expect(chips([printed('2026-10-01', '2026-10-30'), printed('2026-11-01', '2026-11-30')]))
      .toEqual(['2026-10 partly', '2026-11 added']);
  });

  it('after 31 October the next is due on 30 November, that month having no 31st', () => {
    const oct = [printed('2026-10-01', '2026-10-31')];
    expect(accountMonths(oct, '2026-11-29').next).toBeNull();
    expect(accountMonths(oct, '2026-11-30').next).toBe('2026-11');
  });

  it('February in a leap year needs its 29th', () => {
    expect(chips([printed('2028-02-01', '2028-02-28')], '2028-03-01')).toEqual(['2028-02 partly']);
    expect(chips([printed('2028-02-01', '2028-02-29')], '2028-03-01')).toEqual(['2028-02 added']);
  });

  it('overlapping and repeated periods count each day once', () => {
    expect(chips([
      printed('2026-10-01', '2026-10-20'), printed('2026-10-15', '2026-10-31'),
      printed('2026-10-01', '2026-10-20'), printed('2026-11-01', '2026-11-30'),
    ])).toEqual(['2026-10 added', '2026-11 added']);
  });

  it('shows the newest six months, the next one among them, and still knows every missing one', () => {
    const months = accountMonths([printed('2026-01-01', '2026-01-31'), printed('2026-03-01', '2026-10-31')], TODAY);
    expect(months.chips.map((c) => c.month)).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(months.chips[5].state).toBe('next');
    expect(months.missing).toEqual(['2026-02']);
  });
});

describe('accountMonths, for files that print no dates', () => {
  it('a quiet last week is not a gap: the month the file ends in is added', () => {
    expect(chips([roughly('2026-11-02', '2026-11-26')])).toEqual(['2026-11 added']);
  });
  it('only the month it ends in', () => {
    expect(chips([roughly('2026-10-20', '2026-11-18')])).toEqual(['2026-10 partly', '2026-11 added']);
  });
});

it('no statements: no months', () => {
  expect(accountMonths([], TODAY)).toEqual({ chips: [], missing: [], next: null, addedUpTo: null });
});

describe('monthsLine', () => {
  const line = (segments: Parameters<typeof accountMonths>[0], today = TODAY) => monthsLine(accountMonths(segments, today), today);
  it('says what is missing first, then what is next, then how far it goes', () => {
    expect(line([printed('2026-09-01', '2026-09-30'), printed('2026-11-01', '2026-11-30')]))
      .toBe("October's statement is missing. Added up to 30 November.");
    expect(line([printed('2026-08-01', '2026-08-31'), printed('2026-11-01', '2026-11-30')]))
      .toBe('2 statements are missing. Added up to 30 November.');
    expect(line([printed('2026-10-01', '2026-10-31')])).toBe("Next: November's statement. Added up to 31 October.");
    expect(line([printed('2026-11-15', '2026-12-14')])).toBe('Added up to 14 December.');
    expect(line([])).toBe('');
  });
  it('writes the year when it is not this one', () => {
    expect(line([printed('2025-09-01', '2025-09-30')], '2025-10-01')).toBe('Added up to 30 September.');
    expect(line([printed('2025-09-01', '2025-09-30')])).toBe("Next: October 2025's statement. Added up to 30 September 2025.");
  });
});

it('names a month', () => {
  expect(longMonth('2026-09')).toBe('September');
  expect(longMonth('2026-09', true)).toBe('September 2026');
});

it('only accounts filled from statements have months', () => {
  expect(qualifiesForMonths({ primarySource: 'MANUAL', statementsCount: 1 })).toBe(true);
  expect(qualifiesForMonths({ primarySource: 'MANUAL', statementsCount: 0 })).toBe(false);
  expect(qualifiesForMonths({ primarySource: 'ACCOUNT_AGGREGATOR', statementsCount: 3 })).toBe(false);
});
