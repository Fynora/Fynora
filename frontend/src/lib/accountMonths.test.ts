import { describe, expect, it } from 'vitest';
import { aCoverage, aGroup, aStatement } from '../test/statementData';
import { monthBars } from './accountMonths';

const TODAY = '2026-12-29';
const month = (m: string, closingBalance: number | null, over = {}) => aStatement(m, `${m}-01`, `${m}-28`, { closingBalance, ...over });

describe('monthBars', () => {
  it('gives one bar a month, oldest first, and an empty one where no statement ends', () => {
    expect(monthBars([month('2026-11', 300), month('2026-08', 100), month('2026-10', null)], 'SAVINGS', TODAY)).toEqual([
      { month: '2026-08', value: 100, statement: true },
      { month: '2026-09', value: null, statement: false },
      { month: '2026-10', value: null, statement: true },
      { month: '2026-11', value: 300, statement: true },
    ]);
  });

  it('keeps the last twelve months, ending with the newest statement', () => {
    const list = ['2025-08', '2025-09', '2025-12', '2026-03', '2026-09'].map((m, i) => month(m, i));
    const bars = monthBars(list, 'SAVINGS', TODAY);
    expect(bars).toHaveLength(12);
    expect(bars[0]).toEqual({ month: '2025-10', value: null, statement: false });
    expect(bars[11]).toEqual({ month: '2026-09', value: 4, statement: true });
  });

  it('goes by the month a statement ends in', () => {
    expect(monthBars([aStatement('s', '2026-10-16', '2026-11-15', { closingBalance: 9 })], 'SAVINGS', TODAY).map((b) => b.month)).toEqual(['2026-11']);
  });

  it('uses the later of two in one month, and the newer import when both end on the same day', () => {
    const early = aStatement('early', '2026-11-01', '2026-11-15', { closingBalance: 1 });
    const late = aStatement('late', '2026-11-16', '2026-11-30', { closingBalance: 2 });
    expect(monthBars([late, early], 'SAVINGS', TODAY)[0].value).toBe(2);
    const again = aStatement('again', '2026-11-16', '2026-11-30', { closingBalance: 3, importedAt: '2026-12-20T00:00:00Z' });
    const first = { ...late, importedAt: '2026-12-01T00:00:00Z' };
    expect(monthBars([again, first], 'SAVINGS', TODAY)[0].value).toBe(3);
    expect(monthBars([first, again], 'SAVINGS', TODAY)[0].value).toBe(3);
  });

  it('leaves out a replaced statement, even as the newest', () => {
    const bars = monthBars([month('2026-10', 1), month('2026-11', 2, { supersededBy: 'x' })], 'SAVINGS', TODAY);
    expect(bars).toEqual([{ month: '2026-10', value: 1, statement: true }]);
  });

  it("a card shows its total due, never its closing balance, and 0 is a figure", () => {
    const bars = monthBars([month('2026-10', 900, { totalAmountDue: null }), month('2026-11', 900, { totalAmountDue: 0 })], 'CREDIT_CARD', TODAY);
    expect(bars.map((b) => b.value)).toEqual([null, 0]);
  });

  it('places a statement with no printed dates by its last transaction, once the coverage has loaded', () => {
    const undated = aStatement('u', null, null, { closingBalance: 5 });
    expect(monthBars([undated], 'SAVINGS', TODAY)).toEqual([]);
    const g = aGroup('a', 'A', [aStatement('u', '2026-11-03', '2026-11-26')]);
    expect(monthBars([undated], 'SAVINGS', TODAY, aCoverage(g))).toEqual([{ month: '2026-11', value: 5, statement: true }]);
  });

  it('ignores a statement that ends after this month', () => {
    expect(monthBars([month('2026-11', 1), month('2027-06', 2)], 'SAVINGS', TODAY).map((b) => b.month)).toEqual(['2026-11']);
    expect(monthBars([aStatement('s', '2026-12-01', '2026-12-31', { closingBalance: 1 })], 'SAVINGS', TODAY)).toHaveLength(1);
  });

  it('knows a month that a longer statement covers whole', () => {
    const quarter = aStatement('q', '2026-04-10', '2026-07-05', { closingBalance: 2 });
    expect(monthBars([month('2026-03', 1), quarter], 'SAVINGS', TODAY).map((b) => [b.month, b.inside ?? false])).toEqual([
      ['2026-03', false], ['2026-04', false], ['2026-05', true], ['2026-06', true], ['2026-07', false],
    ]);
  });

  it('no statements, no bars', () => expect(monthBars([], 'SAVINGS', TODAY)).toEqual([]));
});
