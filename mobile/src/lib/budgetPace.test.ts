import fs from 'fs';
import path from 'path';
import {
  closestToLimit,
  budgetPace,
  dayCount,
  describePace,
  groupBudgets,
  limitProblem,
  monthClock,
  overallPace,
  overallSummary,
  paceA11yLabel,
  parseLimit,
  recordedNote,
  replaceLimitNote,
  spentPercent,
  withSavedBudget,
  GROUP_LABEL,
} from './budgetPace';

// Same cases as frontend/src/lib/budgetPace.test.ts, run under the phone app's Jest and JS engine,
// plus the parity check at the bottom.

const clock = monthClock(new Date(2026, 10, 17));
const money = (n: number) => '₹' + n.toLocaleString('en-IN');

const SAMPLE = [
  { categoryName: 'Entertainment', spentThisMonth: 600, monthlyLimit: 2000 },
  { categoryName: 'Fuel', spentThisMonth: 2000, monthlyLimit: 4000 },
  { categoryName: 'Food and dining', spentThisMonth: 7200, monthlyLimit: 9000 },
  { categoryName: 'Groceries', spentThisMonth: 4500, monthlyLimit: 8000 },
  { categoryName: 'Shopping', spentThisMonth: 8400, monthlyLimit: 6000 },
];

describe('monthClock', () => {
  it('reads 17 Nov 2026 as day 17 of 30 with 13 left', () => {
    expect(clock).toMatchObject({
      dayOfMonth: 17, daysInMonth: 30, daysLeft: 13, monthEndLabel: '30 Nov', monthLabel: 'November 2026',
    });
    expect(clock.monthFrac).toBeCloseTo(17 / 30);
  });

  it('handles a leap February', () => {
    expect(monthClock(new Date(2028, 1, 29))).toMatchObject({ daysInMonth: 29, daysLeft: 0 });
  });
});

describe('budgetPace', () => {
  it('food 7,200 of 9,000 on day 17 is heading over', () => {
    expect(budgetPace(7200, 9000, clock)).toMatchObject({
      safePerDay: 138, forecast: 12706, forecastOverBy: 3706, overBy: 0, group: 'heading-over',
    });
  });

  it('shopping 8,400 of 6,000 is over with nothing safe', () => {
    expect(budgetPace(8400, 6000, clock)).toMatchObject({ overBy: 2400, safePerDay: 0, remaining: -2400, group: 'over' });
  });

  it('groceries 4,500 of 8,000 is on track', () => {
    expect(budgetPace(4500, 8000, clock)).toMatchObject({ safePerDay: 269, forecast: 7941, forecastOverBy: 0, group: 'on-track' });
  });

  it('spent exactly the limit counts as over', () => {
    expect(budgetPace(9000, 9000, clock).group).toBe('over');
  });

  it('forecast exactly on the limit stays on track', () => {
    expect(budgetPace(100, 3000, monthClock(new Date(2026, 10, 1))).group).toBe('on-track');
  });

  it('nothing spent: forecast 0, on track, full limit spread over days left', () => {
    expect(budgetPace(0, 1300, clock)).toMatchObject({ forecast: 0, safePerDay: 100, spentFrac: 0, group: 'on-track' });
  });

  it('last day: safePerDay 0, never Infinity', () => {
    const p = budgetPace(1000, 2800, monthClock(new Date(2026, 10, 30)));
    expect(p.safePerDay).toBe(0);
    expect(p.remaining).toBe(1800);
  });
});

describe('overallPace', () => {
  it('sums the spend, but each budget keeps its own room: 22,700 of 29,000', () => {
    // Shopping's ₹2,400 over does not come out of the other four budgets' ₹8,700 of room.
    expect(overallPace(SAMPLE, clock)).toMatchObject({
      remaining: 8700, safePerDay: 667, forecast: 40059, forecastOverBy: 11059, group: 'heading-over',
    });
  });

  it('one budget over and one untouched is not "all used": Travel still has its ₹2,500', () => {
    const p = overallPace([
      { spentThisMonth: 7500, monthlyLimit: 5000 },
      { spentThisMonth: 0, monthlyLimit: 2500 },
    ], monthClock(new Date(2026, 10, 26)));
    expect(p).toMatchObject({ remaining: 2500, safePerDay: 625, group: 'heading-over' });
    expect(overallSummary(7500, 7500, p, monthClock(new Date(2026, 10, 26)), money)).toBe(
      '₹7,500 spent of ₹7,500. ₹625 a day safe for 4 days. At this pace ₹8,654 by 30 Nov.',
    );
  });

  it('is over only once every budget is, and then says so', () => {
    const c = monthClock(new Date(2026, 10, 26));
    const atLimit = overallPace([{ spentThisMonth: 5000, monthlyLimit: 5000 }, { spentThisMonth: 2500, monthlyLimit: 2500 }], c);
    expect(atLimit).toMatchObject({ remaining: 0, safePerDay: 0, group: 'over' });
    expect(overallSummary(7500, 7500, atLimit, c, money)).toContain('All of your budgets used.');
    const over = overallPace([{ spentThisMonth: 6000, monthlyLimit: 5000 }, { spentThisMonth: 2500, monthlyLimit: 2500 }], c);
    expect(overallSummary(8500, 7500, over, c, money)).toContain('₹1,000 over your budgets.');
  });

  it('adds each budget\'s own rounded-down amount, so following it never tips one over', () => {
    // 1,000 and 1,000 over 3 days: 333 + 333, not floor(2,000 / 3) = 666 -- the same here, and
    // never more than either budget allows on its own.
    const p = overallPace([{ spentThisMonth: 0, monthlyLimit: 1000 }, { spentThisMonth: 0, monthlyLimit: 1000 }], monthClock(new Date(2026, 10, 27)));
    expect(p.safePerDay).toBe(666);
  });

  it('with no budgets reads as nothing spent, on track', () => {
    expect(overallPace([], clock)).toMatchObject({ forecast: 0, safePerDay: 0, spentFrac: 0, group: 'on-track' });
  });
});

describe('how far the figures reach', () => {
  const nov26 = new Date(2026, 10, 26);

  it('within 2 days of today the figures count as current', () => {
    for (const d of ['2026-11-26', '2026-11-25', '2026-11-24', null, undefined, 'not a date']) {
      expect(monthClock(nov26, d)).toMatchObject({ recordedDays: 26, recordedThroughLabel: null });
    }
  });

  it('3 days behind, the pace runs over the recorded days and promises nothing per day', () => {
    const c = monthClock(nov26, '2026-11-23');
    expect(c).toMatchObject({ recordedDays: 23, recordedThroughLabel: '23 Nov', daysLeft: 4 });
    // 3,000 over 23 days, not over 26.
    expect(budgetPace(3000, 10000, c)).toMatchObject({ forecast: 3913, safePerDay: 0, remaining: 7000, group: 'on-track' });
  });

  it('statements to 10 Nov, seen on 26 Nov: ₹3,000 is about ₹9,000 at that pace, not ₹3,462', () => {
    const c = monthClock(nov26, '2026-11-10');
    const p = budgetPace(3000, 10000, c);
    expect(p).toMatchObject({ forecast: 9000, safePerDay: 0, group: 'on-track' });
    expect(describePace(p, c, money)).toEqual({ main: '₹7,000 left', sub: 'About ₹9,000 by 30 Nov' });
    expect(paceA11yLabel('Groceries', 3000, 10000, p, c, money)).toBe(
      'Groceries: ₹3,000 spent of ₹10,000. ₹7,000 left as of 10 Nov.',
    );
    expect(recordedNote(c)).toBe('Spending recorded up to 10 Nov. Import a newer statement to see this month\'s pace.');
    const heading = budgetPace(4000, 10000, c);
    expect(describePace(heading, c, money)).toEqual({ main: '₹6,000 left', sub: 'Heading ₹2,000 over by 30 Nov' });
    expect(paceA11yLabel('Groceries', 4000, 10000, heading, c, money)).toBe(
      'Groceries: ₹4,000 spent of ₹10,000. ₹6,000 left as of 10 Nov. Heading ₹2,000 over by 30 Nov.',
    );
  });

  it('statements that stop last month: nothing recorded this month, and the page says so', () => {
    const c = monthClock(nov26, '2026-10-31');
    expect(c).toMatchObject({ recordedDays: 0, recordedThroughLabel: '31 Oct' });
    const p = budgetPace(0, 5000, c);
    expect(p).toMatchObject({ forecast: 0, safePerDay: 0, group: 'on-track' });
    expect(describePace(p, c, money)).toEqual({ main: '₹5,000 left', sub: 'Nothing recorded this month' });
    expect(recordedNote(c)).toBe(
      'Nothing recorded for November 2026 yet: your statements reach 31 Oct. Import a newer statement to see this month\'s pace.',
    );
  });

  it('across the year end: 31 Dec seen on 2 Jan is current, 20 Dec is last month', () => {
    expect(monthClock(new Date(2027, 0, 2), '2026-12-31')).toMatchObject({ recordedDays: 2, recordedThroughLabel: null });
    expect(monthClock(new Date(2027, 0, 2), '2026-12-20')).toMatchObject({ recordedDays: 0, recordedThroughLabel: '20 Dec' });
  });

  it('an over budget still reads over, and the summary says what is left as of the date', () => {
    const c = monthClock(nov26, '2026-11-10');
    expect(describePace(budgetPace(6000, 5000, c), c, money)).toEqual({ main: '₹1,000 over', sub: '₹0 left to spend' });
    const all = overallPace([{ spentThisMonth: 3000, monthlyLimit: 10000 }, { spentThisMonth: 6000, monthlyLimit: 5000 }], c);
    expect(overallSummary(9000, 15000, all, c, money)).toBe(
      '₹9,000 spent of ₹15,000. ₹7,000 left in your budgets as of 10 Nov. At this pace ₹27,000 by 30 Nov.',
    );
    expect(all.safePerDay).toBe(0);
  });

  it('says nothing when the figures are current', () => {
    expect(recordedNote(monthClock(nov26, '2026-11-25'))).toBeNull();
  });
});

describe('groupBudgets', () => {
  it('groups problems first and sorts inside each group', () => {
    const g = groupBudgets(SAMPLE, clock);
    expect(g.map((x) => x.group)).toEqual(['over', 'heading-over', 'on-track']);
    expect(g[0].items.map((i) => i.budget.categoryName)).toEqual(['Shopping']);
    expect(g[1].items.map((i) => i.budget.categoryName)).toEqual(['Food and dining']);
    expect(g[2].items.map((i) => i.budget.categoryName)).toEqual(['Groceries', 'Fuel', 'Entertainment']);
  });

  it('omits groups with no budgets', () => {
    expect(groupBudgets([SAMPLE[3]], clock).map((x) => x.group)).toEqual(['on-track']);
    expect(groupBudgets([], clock)).toEqual([]);
  });

  it('sorts over budgets by amount over, largest first', () => {
    const g = groupBudgets([
      { categoryName: 'A', spentThisMonth: 1100, monthlyLimit: 1000 },
      { categoryName: 'B', spentThisMonth: 5000, monthlyLimit: 1000 },
    ], clock);
    expect(g[0].items.map((i) => i.budget.categoryName)).toEqual(['B', 'A']);
  });

  it('sorts heading-over budgets by forecast overshoot, largest first', () => {
    const g = groupBudgets([
      { categoryName: 'Small', spentThisMonth: 600, monthlyLimit: 1000 },
      { categoryName: 'Big', spentThisMonth: 9000, monthlyLimit: 10000 },
    ], clock);
    expect(g.map((x) => x.group)).toEqual(['heading-over']);
    expect(g[0].items.map((i) => i.budget.categoryName)).toEqual(['Big', 'Small']);
  });
});

describe('describePace', () => {
  it('describes each state in the agreed words', () => {
    expect(describePace(budgetPace(8400, 6000, clock), clock, money)).toEqual({ main: '₹2,400 over', sub: '₹0 left to spend' });
    expect(describePace(budgetPace(7200, 9000, clock), clock, money)).toEqual({ main: '₹138 / day safe', sub: 'Heading ₹3,706 over by 30 Nov' });
    expect(describePace(budgetPace(4500, 8000, clock), clock, money)).toEqual({ main: '₹269 / day safe', sub: 'About ₹7,941 by 30 Nov' });
  });

  it('reads Last day on the final day of the month', () => {
    const last = monthClock(new Date(2026, 10, 30));
    expect(describePace(budgetPace(1000, 2800, last), last, money)).toEqual({ main: 'Last day · ₹1,800 left', sub: '' });
  });

  it('says nothing is spent yet instead of "About ₹0"', () => {
    expect(describePace(budgetPace(0, 3000, clock), clock, money)).toEqual({ main: '₹230 / day safe', sub: 'Nothing spent yet' });
  });

  it('an over budget on the last day still reads as over', () => {
    const last = monthClock(new Date(2026, 10, 30));
    expect(describePace(budgetPace(3000, 2800, last), last, money).main).toBe('₹200 over');
  });
});

describe('paceA11yLabel', () => {
  it('reads a heading-over budget with its daily amount and forecast', () => {
    expect(paceA11yLabel('Food and dining', 7200, 9000, budgetPace(7200, 9000, clock), clock, money))
      .toBe('Food and dining: ₹7,200 spent of ₹9,000. ₹138 a day safe for 13 days. Heading ₹3,706 over by 30 Nov.');
  });

  it('reads an over budget', () => {
    expect(paceA11yLabel('Shopping', 8400, 6000, budgetPace(8400, 6000, clock), clock, money))
      .toBe('Shopping: ₹8,400 spent of ₹6,000. ₹2,400 over budget.');
  });

  it('reads the last day', () => {
    const last = monthClock(new Date(2026, 10, 30));
    expect(paceA11yLabel('Fuel', 1000, 2800, budgetPace(1000, 2800, last), last, money))
      .toBe('Fuel: ₹1,000 spent of ₹2,800. Last day, ₹1,800 left.');
  });
});

describe('GROUP_LABEL', () => {
  it('names the three groups', () => {
    expect(GROUP_LABEL).toEqual({ over: 'Over', 'heading-over': 'Heading over at this pace', 'on-track': 'On track' });
  });
});

describe('parity with the web app', () => {
  it('is byte-identical to frontend/src/lib/budgetPace.ts, so both apps say the same thing', () => {
    const web = fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/budgetPace.ts'), 'utf8');
    expect(fs.readFileSync(path.join(__dirname, 'budgetPace.ts'), 'utf8')).toBe(web);
  });
});

describe('wording at the edges', () => {
  const rupees = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
  const dayBeforeLast = monthClock(new Date(2026, 10, 29));

  it('says 1 day, not 1 days', () => {
    expect(dayCount(1)).toBe('1 day');
    expect(dayCount(13)).toBe('13 days');
    const p = budgetPace(100, 1000, dayBeforeLast);
    expect(paceA11yLabel('Fuel', 100, 1000, p, dayBeforeLast, rupees)).toContain('₹900 a day safe for 1 day.');
    expect(overallSummary(100, 1000, p, dayBeforeLast, rupees)).toContain('₹900 a day safe for 1 day.');
  });

  it.each([[5000, 5000], [5000.4, 5000]])('spent %d of %d reads as limit reached, never ₹0 over', (spent, limit) => {
    const p = budgetPace(spent, limit, clock);
    expect(p.group).toBe('over');
    expect(describePace(p, clock, rupees).main).toBe('Limit reached');
    expect(paceA11yLabel('Rent', spent, limit, p, clock, rupees)).toContain('Limit reached.');
    expect(overallSummary(spent, limit, p, clock, rupees)).toContain('All of your budgets used.');
  });

  it('still names the amount from one rupee over', () => {
    expect(describePace(budgetPace(5001, 5000, clock), clock, rupees).main).toBe('₹1 over');
  });

  it('caps a runaway percentage so it cannot overflow the ring', () => {
    expect(spentPercent(0.781)).toBe('78%');
    expect(spentPercent(9.99)).toBe('999%');
    // Never all of it before it is.
    expect(spentPercent(0.996)).toBe('99%');
    expect(spentPercent(1)).toBe('100%');
    expect(spentPercent(1.004)).toBe('100%');
    expect(spentPercent(100000)).toBe('999%+');
  });
});

describe('parseLimit', () => {
  it.each([
    ['5000', 5000], [' 5000 ', 5000], ['10,000', 10000], ['1,25,000', 125000], ['125,000', 125000],
    ['99.50', 99.5], ['5.', 5], ['.5', 0.5], ['2,60,000', 260000], ['260,000', 260000], ['1,000,000', 1000000],
    ['2,60,000.50', 260000.5],
  ])('reads %j as %d', (typed, expected) => {
    expect(parseLimit(typed)).toBe(expected);
  });

  it.each(['', '   ', '0', '0.00', '-5', 'abc', '12abc', '1e5', '0x10', 'Infinity', '12,5', '1,2,3', ',500', '5,000,', '1.2.3'])(
    'refuses %j', (typed) => {
      expect(parseLimit(typed)).toBeNull();
    },
  );

  it.each(['12,50', '1,00', '1,000,00'])('refuses %j rather than saving a wrong amount', (typed) => {
    expect(parseLimit(typed)).toBeNull();
  });
});

describe('withSavedBudget', () => {
  const a = { id: 'a', monthlyLimit: 100 };
  const b = { id: 'b', monthlyLimit: 200 };

  it('replaces the saved budget where it is', () => {
    expect(withSavedBudget([a, b], { id: 'a', monthlyLimit: 900 })).toEqual([{ id: 'a', monthlyLimit: 900 }, b]);
  });

  it('adds a budget it has not seen', () => {
    expect(withSavedBudget([a], b)).toEqual([a, b]);
  });
});

describe('replaceLimitNote', () => {
  it('says what saving will replace', () => {
    expect(replaceLimitNote('Food', 5000, (n) => '₹' + n.toLocaleString('en-IN')))
      .toBe('Food already has a ₹5,000 budget. Saving replaces that limit.');
  });
});

describe('limitProblem', () => {
  it.each([
    ['100.555', 'Enter the monthly limit with at most 2 decimal places.'],
    ['1,000.125', 'Enter the monthly limit with at most 2 decimal places.'],
    ['1000000000000', 'Enter a smaller monthly limit.'],
    ['10,00,00,00,00,000', 'Enter a smaller monthly limit.'],
  ])('explains %j, and parseLimit refuses it', (typed, message) => {
    expect(limitProblem(typed)).toBe(message);
    expect(parseLimit(typed)).toBeNull();
  });

  it.each(['12,50', '1,00', '1,000,00', '12,5', '1,2,3', ',500', '5,000,', '12,50.5'])(
    'asks about the commas in %j instead of guessing the amount', (typed) => {
      expect(limitProblem(typed)).toBe('Check the commas in this amount. For paise, use a point: 12.50.');
      expect(parseLimit(typed)).toBeNull();
    },
  );

  it.each(['2,60,000', '260,000', '1,000.50'])('has no complaint about the commas in %j', (typed) => {
    expect(limitProblem(typed)).toBeNull();
  });

  it('accepts the largest limit the server stores', () => {
    expect(parseLimit('999999999999.99')).toBe(999999999999.99);
    expect(limitProblem('999999999999.99')).toBeNull();
  });

  it.each(['', '0', 'abc', '1e99', '5000'])('has nothing specific to say about %j', (typed) => {
    expect(limitProblem(typed)).toBeNull();
  });
});

describe('closestToLimit', () => {
  const of = (categoryName: string, spentThisMonth: number, monthlyLimit: number) => ({ categoryName, spentThisMonth, monthlyLimit });
  const names = (budgets: { categoryName: string }[]) => budgets.map((b) => b.categoryName);
  it('puts the budget with the least of its limit left first, by share and not by rupees', () => {
    const budgets = [of('Rent', 20000, 40000), of('Fun', 0, 500), of('Dining', 950, 1000), of('Fuel', 1500, 1000)];
    expect(names(closestToLimit(budgets))).toEqual(['Fuel', 'Dining', 'Rent', 'Fun']);
    expect(names(budgets)).toEqual(['Rent', 'Fun', 'Dining', 'Fuel']);
  });
  it('gives one order however the list arrives: equal shares go by the bigger limit, then by name', () => {
    // Nothing spent yet, as on the 1st, or before this month's statement is in.
    const unspent = [of('Fuel', 0, 2000), of('Rent', 0, 40000), of('Bills', 0, 2000), of('Food', 0, 9000)];
    for (const list of [unspent, [...unspent].reverse()]) {
      expect(names(closestToLimit(list))).toEqual(['Rent', 'Food', 'Bills', 'Fuel']);
    }
  });
  it('puts a budget with no limit last', () => {
    expect(names(closestToLimit([of('None', 300, 0), of('B', 5, 10), of('Unspent', 0, 100)]))).toEqual(['B', 'Unspent', 'None']);
  });
});
