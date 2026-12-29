import { aCoverage, aGroup, aStatement } from '../test/statementData';
import {
  bandLine, datesLine, entries, entriesInYear, firstEntries, rowAmount, rowSpoken, sameFile, statementDates, stripSpoken, yearsToShow,
  type Entry,
} from './statementScreen';
import { timelineRow } from './statementTimeline';
import type { AccountCoverage } from '../api/endpoints';
import type { AccountStatementGroup, StatementSummary } from '../types';

const named = (id: string, start: string | null, end: string | null, name: string, over: Partial<StatementSummary> = {}) =>
  aStatement(id, start, end, { displayTitle: 'SBI Savings ••4821', displaySubtitle: name, ...over });
const month = (m: number, year = 2026, over: Partial<StatementSummary> = {}) => {
  const mm = String(m).padStart(2, '0');
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return named(`${year}-${mm}`, `${year}-${mm}-01`, `${year}-${mm}-${last}`, `M${mm} ${year} statement`, over);
};
const coverageOf = (...list: AccountCoverage[]) => new Map(list.map((c) => [c.accountId, c]));
const datesFor = (g: AccountStatementGroup, c?: AccountCoverage) => statementDates([g], c ? coverageOf(c) : new Map());
const idOf = (e: Entry) => (e.kind === 'gap' ? `gap ${e.gap.start}` : e.statement.id);

describe('yearsToShow', () => {
  const years = (...statements: StatementSummary[]) => {
    const g = aGroup('a', 'SBI Savings', statements);
    return yearsToShow([g], datesFor(g));
  };
  it('has every year a statement touches, oldest first', () => {
    expect(years(month(3, 2026), month(11, 2025))).toEqual([2025, 2026]);
    expect(years(named('x', '2024-12-16', '2025-01-15', 'Jan 2025 statement'))).toEqual([2024, 2025]);
  });
  it('has the year a statement with no dates was imported', () => {
    expect(years(month(3, 2026), aStatement('u', null, null, { importedAt: '2024-06-10T10:00:00Z' }))).toEqual([2024, 2026]);
  });
  it('has the year of a replaced statement, so it can be reached', () => {
    expect(years(month(3, 2026), month(5, 2023, { supersededBy: 'gone' }))).toEqual([2023, 2026]);
  });
  it('has no year only a gap touches', () => {
    const g = aGroup('a', 'SBI Savings', [month(1, 2024), month(1, 2026)]);
    expect(yearsToShow([g], datesFor(g, aCoverage(g, [['2024-02-01', '2025-12-31']])))).toEqual([2024, 2026]);
  });
  it('has none without statements', () => expect(yearsToShow([], new Map())).toEqual([]));
});

describe('entries', () => {
  it('puts a gap between the statements around it, oldest first', () => {
    const g = aGroup('a', 'SBI Savings', [month(8), month(6), month(5)]);
    const c = aCoverage(g, [['2026-07-01', '2026-07-31']]);
    expect(entries(timelineRow(g, c), datesFor(g, c)).map(idOf)).toEqual(['2026-05', '2026-06', 'gap 2026-07-01', '2026-08']);
  });
  it('keeps a replaced statement beside the one that replaced it', () => {
    const g = aGroup('a', 'SBI Savings', [month(6), month(5, 2026, { id: 'old', supersededBy: 'new' }), month(5, 2026, { id: 'new', importedAt: '2026-12-02T10:00:00Z' })]);
    expect(entries(timelineRow(g, undefined), datesFor(g)).map(idOf)).toEqual(['old', 'new', '2026-06']);
  });
});

describe('entriesInYear', () => {
  const over = named('ny', '2025-12-16', '2026-01-15', 'Jan 2026 statement');
  const g = aGroup('a', 'SBI Savings', [month(3), over, aStatement('u', null, null, { importedAt: '2024-06-10T10:00:00Z' })]);
  const c = aCoverage(g, [['2026-01-16', '2026-02-28']]);
  const dates = datesFor(g, c);
  const list = entries(timelineRow(g, c), dates);
  it('has a statement over New Year in both years, newest first, with the gap in its own', () => {
    expect(entriesInYear(list, dates, 2026).map(idOf)).toEqual(['2026-03', 'gap 2026-01-16', 'ny']);
    expect(entriesInYear(list, dates, 2025).map(idOf)).toEqual(['ny']);
  });
  it('has a statement with no dates in the year it was imported', () => expect(entriesInYear(list, dates, 2024).map(idOf)).toEqual(['u']));
});

describe('firstEntries', () => {
  const g = aGroup('a', 'SBI Savings', []);
  const s = (n: number): Entry => ({ kind: 'statement', statement: aStatement(`s${n}`, null, null), group: g });
  const gap: Entry = { kind: 'gap', gap: { accountId: 'a', start: '2026-03-01', end: '2026-03-31', before: null, after: null }, group: g };
  const eleven = Array.from({ length: 11 }, (_, i) => s(i + 1));
  it('shows four statements, and a gap wherever it is', () => {
    const { shown, hidden } = firstEntries([...eleven.slice(0, 8), gap, ...eleven.slice(8)], false);
    expect(shown.map(idOf)).toEqual(['s1', 's2', 's3', 's4', 'gap 2026-03-01']);
    expect(hidden).toBe(7);
  });
  it('hides none of four, and none when all are asked for', () => {
    expect(firstEntries(eleven.slice(0, 4), false)).toEqual({ shown: eleven.slice(0, 4), hidden: 0 });
    expect(firstEntries(eleven, true)).toEqual({ shown: eleven, hidden: 0 });
  });
});

describe('datesLine', () => {
  const line = (s: StatementSummary, approximate?: [string, string]) => {
    const g = aGroup('a', 'SBI Savings', [s]);
    return datesLine(s, datesFor(g, approximate && aCoverage(g, [], { [s.id]: approximate })));
  };
  it('says nothing the name already says', () => {
    expect(line(named('a', '2026-11-01', '2026-11-30', 'Nov 2026 statement'))).toBeNull();
    expect(line(named('a', '2026-01-01', '2026-03-31', 'Jan – Mar 2026'))).toBeNull();
    expect(line(named('a', '2028-02-01', '2028-02-29', 'Feb 2028 statement'))).toBeNull();
    expect(line(named('a', '2026-11-01', '2026-11-15', '1–15 Nov 2026'))).toBeNull();
  });
  it('gives the dates of a card cycle and of a part month', () => {
    expect(line(named('a', '2026-03-16', '2026-04-15', 'Apr 2026 statement'))).toBe('16 Mar to 15 Apr');
    expect(line(named('a', '2028-02-01', '2028-02-28', 'Feb 2028 statement'))).toBe('1 to 28 February');
  });
  it('says About when they come from transactions, whole month or not', () => {
    expect(line(named('a', null, null, 'Uploaded Aug 2026'), ['2026-08-03', '2026-08-28'])).toBe('About 3 to 28 August 2026');
    expect(line(named('a', null, null, 'Uploaded Aug 2026'), ['2026-08-01', '2026-08-31'])).toBe('About 1 to 31 August 2026');
  });
  it('gives the dates with their year when there is only a file name', () => {
    expect(line(aStatement('a', '2026-11-01', '2026-11-30'))).toBe('1 to 30 November 2026');
  });
  it('says so when there are none', () => expect(line(named('a', null, null, 'Uploaded Aug 2026'))).toBe('No dates printed'));
});

describe('bandLine', () => {
  const sbi = aGroup('sbi', 'SBI Savings', [month(8), month(10)]);
  const axis = aGroup('axis', 'Axis Savings', [month(8), month(9)]);
  const closed = aGroup('old', 'Old account', [month(8)], { deleted: true });
  const bankSync = aGroup('sync', 'Synced', [month(8)], { primarySource: 'ACCOUNT_AGGREGATOR' });
  const sep: [string, string] = ['2026-09-01', '2026-09-30'];
  const gapRow = timelineRow(sbi, aCoverage(sbi, [sep]));
  const clear = timelineRow(axis, aCoverage(axis));
  const text = (rows: Parameters<typeof bandLine>[0], year = 2026, checking = false) => bandLine(rows, year, checking)?.text;

  it('names one gap, and counts more', () => {
    expect(bandLine([gapRow, clear], 2026, false)).toEqual({ text: 'SBI Savings has no statement for 1 to 30 September.', gaps: gapRow.gaps });
    expect(text([timelineRow(sbi, aCoverage(sbi, [sep, ['2026-03-01', '2026-03-31']]))])).toBe('2 stretches have no statement.');
  });
  it('has only the gaps of that year', () => expect(text([gapRow], 2025)).toBe('No days missed between your statements.'));
  it('says no days are missed, and what that leaves out', () => {
    expect(text([clear])).toBe('No days missed between your statements.');
    for (const g of [closed, bankSync]) expect(text([clear, timelineRow(g, undefined)])).toBe('No days missed, leaving out deleted and Bank Sync accounts.');
  });
  it('does not call days beside a file with no printed dates covered', () => {
    const g = aGroup('csv', 'CSV', [aStatement('c', null, null), month(9)]);
    const row = timelineRow(g, aCoverage(g, [['2026-08-28', '2026-08-31']], { c: ['2026-08-02', '2026-08-27'] }));
    expect(text([row])).toBe('No clear gaps between your statements.');
    expect(text([row, timelineRow(closed, undefined)])).toBe('No clear gaps, leaving out deleted and Bank Sync accounts.');
    expect(text([row], 2025)).toBe('No days missed between your statements.');
  });
  it('names an account that could not be checked, and never says no days are missed then', () => {
    const unknown = timelineRow(sbi, undefined);
    expect(text([unknown, clear])).toBe("We couldn't check SBI Savings for gaps.");
    expect(text([unknown, timelineRow(axis, undefined)])).toBe("We couldn't check SBI Savings and Axis Savings for gaps.");
    expect(text([gapRow, timelineRow(axis, undefined)])).toBe("SBI Savings has no statement for 1 to 30 September. We couldn't check Axis Savings for gaps.");
  });
  it('says nothing while checking, or when no account is checked', () => {
    expect(bandLine([gapRow], 2026, true)).toBeNull();
    expect(bandLine([timelineRow(closed, undefined)], 2026, false)).toBeNull();
  });
});

describe('stripSpoken', () => {
  const g = aGroup('a', 'SBI Savings', [month(8), month(10), month(8, 2026, { id: 'old', supersededBy: '2026-08' })]);
  it('counts the statements and names the gaps', () => {
    expect(stripSpoken(timelineRow(g, aCoverage(g, [['2026-09-01', '2026-09-30']])), 2026)).toBe('2026: 2 statements, none for 1 to 30 September');
    expect(stripSpoken(timelineRow(g, aCoverage(g)), 2026)).toBe('2026: 2 statements');
    expect(stripSpoken(timelineRow(aGroup('b', 'B', [month(8)]), undefined), 2026)).toBe('2026: 1 statement');
  });
  it('makes sense in a year with only a gap', () => {
    const wide = aGroup('c', 'C', [month(12, 2024), month(1, 2026)]);
    expect(stripSpoken(timelineRow(wide, aCoverage(wide, [['2025-01-01', '2025-12-31']])), 2025)).toBe('2025: no statements, none for 1 Jan to 31 Dec');
  });
});

describe('a row', () => {
  const g = aGroup('a', 'SBI Savings', []);
  it('is spoken as one sentence', () => {
    const s = named('a', '2026-08-01', '2026-08-31', 'Aug 2026 statement', { transactionsImported: 21, duplicateCount: 2, closingBalance: 170719.24 });
    expect(rowSpoken(s, datesFor(aGroup('a', 'x', [s])))).toBe('Aug 2026 statement, 21 transactions, 2 possible duplicates, closing balance ₹1,70,719.24');
  });
  it('has its dates, and a card its total due', () => {
    const s = named('a', '2026-03-16', '2026-04-15', 'Apr 2026 statement', { transactionsImported: 1, totalAmountDue: 0, closingBalance: 5 });
    expect(rowSpoken(s, datesFor(aGroup('a', 'x', [s])))).toBe('Apr 2026 statement, 16 Mar to 15 Apr, 1 transaction, total due ₹0.00');
  });
  it('never reads out the dots', () => {
    const s = aStatement('a', '2026-08-01', '2026-08-31', { displayTitle: 'SBI Savings ••4821' });
    expect(rowSpoken(s, datesFor(g))).not.toContain('••');
    expect(rowSpoken(s, datesFor(g))).toContain('ending 4821');
  });
  it('has no amount when none was printed or sent', () => {
    expect(rowAmount(aStatement('a', null, null))).toBeNull();
    expect(rowAmount(aStatement('a', null, null, { totalAmountDue: undefined, closingBalance: -20.5 }))).toEqual({ label: 'Closing balance', amount: -20.5 });
  });
});

describe('sameFile', () => {
  const first = aStatement('1', null, null, { importedAt: '2026-01-01T00:00:00Z' });
  const third = aStatement('3', null, null, { importedAt: '2026-03-01T00:00:00Z', sameFileAs: '1' });
  const second = aStatement('2', null, null, { importedAt: '2026-02-01T00:00:00Z', sameFileAs: '1' });
  it('has every copy, first import first, from any of them', () => {
    for (const s of [first, second, third]) expect(sameFile(s, [third, first, second]).map((x) => x.id)).toEqual(['1', '2', '3']);
  });
  it('is empty for a file imported once, or whose first copy is gone', () => {
    expect(sameFile(first, [first])).toEqual([]);
    expect(sameFile(second, [second])).toEqual([]);
  });
});
