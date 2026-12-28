import { describe, expect, it } from 'vitest';
import { aCoverage, aGroup, aStatement } from '../test/statementData';
import { countInYear, gapLine, place, shortHistory, spanText, timelineRow, yearsWithStatements } from './statementTimeline';

const months = (year: number, list: number[]) => list.map((m) => {
  const mm = String(m).padStart(2, '0');
  return aStatement(`m${m}`, `${year}-${mm}-01`, `${year}-${mm}-${new Date(year, m, 0).getDate()}`);
});
const sbi = aGroup('sbi', 'SBI Savings', months(2026, [6, 7, 8, 10, 11]));
const hdfc = aGroup('hdfc', 'HDFC Savings', months(2026, [4, 5]));

describe('bars', () => {
  it('draws a calendar month and a 16th to 15th card period from their real dates', () => {
    const g = aGroup('a', 'Card', [aStatement('s1', '2026-04-01', '2026-04-30'), aStatement('s2', '2026-07-16', '2026-08-15')]);
    expect(timelineRow(g, aCoverage(g)).bars).toEqual([
      { ids: ['s1'], start: '2026-04-01', end: '2026-04-30', approximate: false, level: 0 },
      { ids: ['s2'], start: '2026-07-16', end: '2026-08-15', approximate: false, level: 0 },
    ]);
  });

  it('joins two statements for the same dates into one bar with both ids, newest first', () => {
    const g = aGroup('a', 'A', [
      aStatement('old', '2026-05-01', '2026-05-31', { importedAt: '2026-06-02T00:00:00Z' }),
      aStatement('new', '2026-05-01', '2026-05-31', { importedAt: '2026-11-20T00:00:00Z' }),
    ]);
    const { bars, levels } = timelineRow(g, aCoverage(g));
    expect(bars.map((b) => b.ids)).toEqual([['new', 'old']]);
    expect(levels).toBe(1);
  });

  it('puts two that share 2 days on two levels, and two that share 1 day on one', () => {
    const two = aGroup('a', 'A', [aStatement('s1', '2026-01-01', '2026-01-31'), aStatement('s2', '2026-01-30', '2026-02-28')]);
    expect(timelineRow(two, aCoverage(two)).bars.map((b) => b.level)).toEqual([0, 1]);
    const one = aGroup('a', 'A', [aStatement('s1', '2026-01-01', '2026-01-31'), aStatement('s2', '2026-01-31', '2026-02-28')]);
    expect(timelineRow(one, aCoverage(one))).toMatchObject({ levels: 1, bars: [{ level: 0 }, { level: 0 }] });
  });

  it('gives every one of three overlapping statements its own level', () => {
    const g = aGroup('a', 'A', [
      aStatement('s1', '2026-01-01', '2026-06-30'), aStatement('s2', '2026-02-01', '2026-05-31'), aStatement('s3', '2026-03-01', '2026-03-31'),
    ]);
    const row = timelineRow(g, aCoverage(g));
    expect(row.bars.map((b) => b.level)).toEqual([0, 1, 2]);
    expect(row.levels).toBe(3);
  });

  it('leaves replaced statements out of the bars and the count', () => {
    const g = aGroup('a', 'A', [
      aStatement('old', '2026-07-01', '2026-07-31', { supersededBy: 'new' }), aStatement('new', '2026-07-01', '2026-07-31'),
    ]);
    const row = timelineRow(g, aCoverage(g));
    expect(row.bars.map((b) => b.ids)).toEqual([['new']]);
    expect(countInYear([g], [row], 2026)).toBe(1);
  });

  it('takes the dates of a file that prints none from its segment, and from the list alone when coverage is missing', () => {
    const g = aGroup('a', 'A', [aStatement('csv', null, null), aStatement('s1', '2026-04-01', '2026-04-30')]);
    const row = timelineRow(g, aCoverage(g, [], { csv: ['2026-03-04', '2026-03-28'] }));
    expect(row.bars[0]).toEqual({ ids: ['csv'], start: '2026-03-04', end: '2026-03-28', approximate: true, level: 0 });
    expect(timelineRow(g, undefined).bars.map((b) => b.ids)).toEqual([['s1']]);
  });

  it('counts a statement with no dates and no transactions, and draws no bar for it', () => {
    const g = aGroup('a', 'A', [aStatement('none', null, null, { importedAt: '2026-08-02T10:00:00Z' }), aStatement('s1', '2026-04-01', '2026-04-30')]);
    const row = timelineRow(g, aCoverage(g));
    expect(row.bars).toHaveLength(1);
    expect(countInYear([g], [row], 2026)).toBe(2);
    expect(countInYear([g], [row], 2025)).toBe(0);
  });

  it('draws and counts a statement over the new year in both years', () => {
    const g = aGroup('a', 'Card', [aStatement('s1', '2025-12-16', '2026-01-15')]);
    const row = timelineRow(g, aCoverage(g));
    expect(yearsWithStatements([row])).toEqual([2025, 2026]);
    expect(countInYear([g], [row], 2025)).toBe(1);
    expect(countInYear([g], [row], 2026)).toBe(1);
    expect(place('2025-12-16', '2026-01-15', 2025)).toEqual({ left: 349 / 365, width: 16 / 365 });
    expect(place('2025-12-16', '2026-01-15', 2026)).toEqual({ left: 0, width: 15 / 365 });
    expect(place('2025-12-16', '2026-01-15', 2024)).toBeNull();
    expect(place('2025-12-16', '2026-01-15', 2027)).toBeNull();
  });

  it('places 29 February and 31 December of a leap year inside the row', () => {
    expect(place('2028-02-29', '2028-02-29', 2028)).toEqual({ left: 59 / 366, width: 1 / 366 });
    const last = place('2028-12-31', '2028-12-31', 2028)!;
    expect(last.left + last.width).toBeCloseTo(1, 10);
  });

  it('starts 1 March in the same place as the month line, in a leap year and a normal one', () => {
    expect(place('2028-03-01', '2028-03-31', 2028)!.left).toBe(60 / 366);
    expect(place('2026-03-01', '2026-03-31', 2026)!.left).toBe(59 / 365);
  });
});

describe('gaps', () => {
  it('keeps a one-day gap between printed periods, with the balances either side', () => {
    const g = aGroup('a', 'A', [aStatement('s1', '2026-01-01', '2026-01-30'), aStatement('s2', '2026-02-01', '2026-02-28')]);
    expect(timelineRow(g, aCoverage(g, [['2026-01-31', '2026-01-31', 100, 250.5]])).gaps)
      .toEqual([{ accountId: 'a', start: '2026-01-31', end: '2026-01-31', before: 100, after: 250.5 }]);
  });

  it('treats balances an older server does not send as unknown', () => {
    const coverage = aCoverage(sbi, [['2026-09-01', '2026-09-30']]);
    delete coverage.gaps[0].balanceBefore; delete coverage.gaps[0].balanceAfter;
    expect(timelineRow(sbi, coverage).gaps[0]).toMatchObject({ before: null, after: null });
  });

  it('drops 27 Nov to 2 Dec beside a file with no dates, and keeps 27 Sep to 2 Nov', () => {
    const g = aGroup('a', 'A', [aStatement('csv', null, null), aStatement('s1', '2026-12-03', '2026-12-31')]);
    expect(timelineRow(g, aCoverage(g, [['2026-11-27', '2026-12-02']], { csv: ['2026-11-01', '2026-11-26'] })).gaps).toEqual([]);
    const h = aGroup('a', 'A', [aStatement('s1', '2026-09-01', '2026-09-26'), aStatement('csv', null, null)]);
    expect(timelineRow(h, aCoverage(h, [['2026-09-27', '2026-11-02']], { csv: ['2026-11-03', '2026-11-26'] })).gaps).toHaveLength(1);
  });

  it('judges a gap by the printed statement when one also touches that side', () => {
    const g = aGroup('a', 'A', [
      aStatement('csv', null, null), aStatement('s0', '2026-11-01', '2026-11-26'), aStatement('s1', '2026-12-03', '2026-12-31'),
    ]);
    expect(timelineRow(g, aCoverage(g, [['2026-11-27', '2026-12-02']], { csv: ['2026-11-04', '2026-11-26'] })).gaps).toHaveLength(1);
  });

  it('has no gaps for deleted and Bank Sync accounts', () => {
    for (const over of [{ deleted: true }, { primarySource: 'ACCOUNT_AGGREGATOR' as const }]) {
      const g = { ...sbi, ...over };
      expect(timelineRow(g, aCoverage(g, [['2026-09-01', '2026-09-30']]))).toMatchObject({ gaps: [], gapsKnown: true });
      expect(timelineRow(g, undefined)).toMatchObject({ gaps: [], gapsKnown: true });
    }
  });
});

describe('the line under the heading', () => {
  const september: [string, string] = ['2026-09-01', '2026-09-30'];
  const row = (g: typeof sbi, gaps: [string, string][] = []) => timelineRow(g, aCoverage(g, gaps));

  it('says there are none, names one, and names two', () => {
    expect(gapLine([row(hdfc)], 2026)).toBe('No gaps between them.');
    expect(gapLine([row(sbi, [september]), row(hdfc)], 2026)).toBe("One stretch isn't covered: SBI Savings, 1 to 30 September.");
    expect(gapLine([row(sbi, [september]), row(hdfc, [['2026-05-03', '2026-05-09']])], 2026))
      .toBe("2 stretches aren't covered: SBI Savings, 1 to 30 September; HDFC Savings, 3 to 9 May.");
  });

  it('names three and counts the rest', () => {
    const gaps: [string, string][] = [['2026-01-05', '2026-01-06'], ['2026-02-05', '2026-02-06'], ['2026-03-05', '2026-03-06'], ['2026-04-05', '2026-04-05']];
    expect(gapLine([row(sbi, gaps)], 2026)).toBe(
      "4 stretches aren't covered: SBI Savings, 5 to 6 January; SBI Savings, 5 to 6 February; SBI Savings, 5 to 6 March; and 1 more.");
  });

  it('keeps to the year shown, and gives both years of a gap that crosses it', () => {
    const over = row(sbi, [['2025-12-10', '2026-01-09']]);
    expect(gapLine([over], 2026)).toBe("One stretch isn't covered: SBI Savings, 10 Dec 2025 to 9 Jan 2026.");
    expect(gapLine([over], 2025)).toContain('10 Dec 2025 to 9 Jan 2026');
    expect(gapLine([over], 2027)).toBe('No gaps between them.');
  });

  it('says it could not check, never no gaps, when one coverage is missing', () => {
    expect(gapLine([row(sbi), timelineRow(hdfc, undefined)], 2026)).toBe("We couldn't check HDFC Savings for gaps.");
    expect(gapLine([row(sbi, [september]), timelineRow(hdfc, undefined)], 2026))
      .toBe("One stretch isn't covered: SBI Savings, 1 to 30 September. We couldn't check HDFC Savings for gaps.");
    expect(gapLine([timelineRow(sbi, undefined), timelineRow(hdfc, undefined)], 2026))
      .toBe("We couldn't check SBI Savings and HDFC Savings for gaps.");
  });

  it('does not call accounts it never checks free of gaps', () => {
    const gone = timelineRow({ ...hdfc, deleted: true }, undefined);
    expect(gapLine([gone], 2026)).toBe('');
    expect(gapLine([row(sbi), gone], 2026)).toBe('No gaps, leaving out deleted and Bank Sync accounts.');
  });
});

describe('one account with little history', () => {
  const two = aGroup('hdfc', 'HDFC Savings', [aStatement('s1', '2026-10-01', '2026-10-31'), aStatement('s2', '2026-11-01', '2026-11-30')]);
  const apart = aGroup('hdfc', 'HDFC Savings', [aStatement('s1', '2026-09-01', '2026-09-30'), aStatement('s2', '2026-11-01', '2026-11-30')]);

  it('gives the dates it covers', () => {
    expect(shortHistory([timelineRow(two, aCoverage(two))]))
      .toEqual({ title: 'HDFC Savings is covered from 1 Oct to 30 Nov 2026', line: '2 statements, with no gap between them.' });
    const one = { ...two, statements: two.statements.slice(1) };
    expect(shortHistory([timelineRow(one, aCoverage(one))]))
      .toEqual({ title: 'HDFC Savings is covered from 1 to 30 November 2026', line: '1 statement.' });
  });

  it('gives what is not covered', () => {
    expect(shortHistory([timelineRow(apart, aCoverage(apart, [['2026-10-01', '2026-10-31']]))]))
      .toEqual({ title: 'HDFC Savings has 2 statements', line: 'Nothing covers 1 to 31 October 2026.' });
  });

  it('claims nothing it could not check', () => {
    expect(shortHistory([timelineRow(two, undefined)]))
      .toEqual({ title: 'HDFC Savings has 2 statements', line: "We couldn't check for gaps." });
    const gone = { ...two, deleted: true };
    expect(shortHistory([timelineRow(gone, undefined)]))
      .toEqual({ title: 'HDFC Savings has 2 statements', line: 'They run from 1 Oct to 30 Nov 2026.' });
    const undated = aGroup('hdfc', 'HDFC Savings', [aStatement('s1', null, null)]);
    expect(shortHistory([timelineRow(undated, aCoverage(undated))]))
      .toEqual({ title: 'HDFC Savings has 1 statement', line: 'It has no dates to show.' });
  });

  it('says about when the dates come from transactions', () => {
    const csv = aGroup('hdfc', 'HDFC Savings', [aStatement('csv', null, null)]);
    expect(shortHistory([timelineRow(csv, aCoverage(csv, [], { csv: ['2026-10-03', '2026-11-28'] }))])!.title)
      .toBe('HDFC Savings is covered from about 3 Oct to 28 Nov 2026');
  });

  it('leaves a statement with no dates out of what it says is covered', () => {
    const undated = aStatement('u', null, null);
    const three = aGroup('hdfc', 'HDFC Savings', [...two.statements, undated]);
    expect(shortHistory([timelineRow(three, aCoverage(three))]))
      .toEqual({ title: 'HDFC Savings is covered from 1 Oct to 30 Nov 2026', line: '2 statements, with no gap between them. One more has no dates to show.' });
    const mostly = aGroup('hdfc', 'HDFC Savings', [two.statements[1], undated, aStatement('v', null, null)]);
    expect(shortHistory([timelineRow(mostly, aCoverage(mostly))])!.line).toBe('1 statement. 2 more have no dates to show.');
    const between = aGroup('hdfc', 'HDFC Savings', [...apart.statements, undated]);
    expect(shortHistory([timelineRow(between, aCoverage(between, [['2026-10-01', '2026-10-31']]))])!.line)
      .toBe('Nothing covers 1 to 31 October 2026. One more has no dates to show.');
    const gone = { ...mostly, deleted: true };
    expect(shortHistory([timelineRow(gone, undefined)])!.line).toBe('One runs from 1 to 30 November 2026. 2 more have no dates to show.');
  });

  it('is not used for two accounts, or for four statements that are not replaced', () => {
    expect(shortHistory([timelineRow(two, aCoverage(two)), timelineRow(sbi, aCoverage(sbi))])).toBeNull();
    const four = aGroup('a', 'A', months(2026, [1, 2, 3, 4]));
    expect(shortHistory([timelineRow(four, aCoverage(four))])).toBeNull();
    const replaced = { ...four, statements: [{ ...four.statements[0], supersededBy: 'm2' }, ...four.statements.slice(1)] };
    expect(shortHistory([timelineRow(replaced, aCoverage(replaced))])).not.toBeNull();
    expect(shortHistory([])).toBeNull();
  });
});

it('writes dates without repeating what both ends share', () => {
  expect(spanText('2026-09-05', '2026-09-05')).toBe('5 September 2026');
  expect(spanText('2026-09-01', '2026-09-30')).toBe('1 to 30 September 2026');
  expect(spanText('2026-07-16', '2026-08-15')).toBe('16 Jul to 15 Aug 2026');
  expect(spanText('2025-12-16', '2026-01-15', false)).toBe('16 Dec 2025 to 15 Jan 2026');
});

describe('days beside a file with no printed dates', () => {
  // A CSV whose first payment is on the 3rd: 1 and 2 September are not called a gap, nor called covered.
  const g = aGroup('a', 'HDFC Savings', [aStatement('aug', '2026-08-01', '2026-08-31'), aStatement('csv', null, null), aStatement('oct', '2026-10-01', '2026-10-31')]);
  const row = timelineRow(g, aCoverage(g, [['2026-09-01', '2026-09-02'], ['2026-09-27', '2026-09-30']], { csv: ['2026-09-03', '2026-09-26'] }));

  it('are kept apart from the gaps', () => {
    expect(row.gaps).toEqual([]);
    expect(row.unsure).toEqual([{ start: '2026-09-01', end: '2026-09-02' }, { start: '2026-09-27', end: '2026-09-30' }]);
  });

  it('make the summary say no clear gap', () => {
    expect(shortHistory([row])).toEqual({ title: 'HDFC Savings is covered from about 1 Aug to 31 Oct 2026', line: '3 statements, with no clear gap between them.' });
    expect(gapLine([row], 2026)).toBe('No clear gaps between them.');
    expect(gapLine([row, timelineRow({ ...hdfc, deleted: true }, undefined)], 2026)).toBe('No clear gaps, leaving out deleted and Bank Sync accounts.');
  });

  it('change nothing in another year', () => {
    const later = aGroup('a', 'HDFC Savings', [...g.statements, ...months(2027, [1, 2])]);
    const both = timelineRow(later, aCoverage(later, [['2026-09-01', '2026-09-02']], { csv: ['2026-09-03', '2026-09-30'] }));
    expect(gapLine([both], 2027)).toBe('No gaps between them.');
  });
});
