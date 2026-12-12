import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MoneyFlow, MoneyFlowResult, MoneyFlowShown, MonthReach, MonthReachCode } from '../types';
import { barTotal, headline, headlineParts, notes, parts, reachLine, trendLabel } from './moneyFlow';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), 'utf8');

interface Case {
  name: string; month: string; reachCode: MonthReachCode; categories: string[]; result: MoneyFlowResult;
  shown: MoneyFlowShown; shownCategories: number[]; headline: string;
}
/** The same file holds the server and the phone to these answers. */
const CASES: Case[] = JSON.parse(read('../../../backend/src/test/resources/money-flow-cases.json'));

const reach = (over: Partial<MonthReach> = {}): MonthReach => ({
  code: 'REACHES_END', from: '2026-11-01', through: '2026-11-30', trackedAccounts: 3, behind: [], unchecked: [], ...over,
});

function flow(over: Partial<Omit<MoneyFlow, 'shown'>> & { shown?: Partial<MoneyFlowShown> } = {}): MoneyFlow {
  const shown: MoneyFlowShown = { income: 0, expense: 0, uncounted: 0, invested: 0, kept: 0, leftOver: 0, ...over.shown };
  return {
    month: '2026-11', result: 'KEPT', reach: reach(), income: shown.income, expense: shown.expense, kept: shown.kept,
    uncounted: shown.uncounted, uncountedCount: shown.uncounted > 0 ? 1 : 0, uncountedReason: null, invested: shown.invested,
    categories: [], ...over, shown,
  };
}

const fromCase = (c: Case): MoneyFlow => flow({
  month: c.month, result: c.result, reach: reach({ code: c.reachCode }), shown: c.shown,
  categories: c.shownCategories.map((shown, i) => ({
    id: `c${i}`, name: `Category ${i}`, amount: Number(c.categories[i]), shown, givenBack: 0, givenBackShown: 0,
  })),
});

const sum = (xs: { shown: number }[]) => xs.reduce((n, x) => n + x.shown, 0);
const SPENDING = ['category', 'rest'];

describe('every shared case', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const f = fromCase(c);
    expect(headline(f)).toBe(c.headline);
    expect(headlineParts(f).map((p) => p.text).join('')).toBe(c.headline);
    for (const named of [0, 3, 5]) {
      const all = parts(f, named);
      const spending = all.filter((p) => SPENDING.includes(p.kind));
      expect(sum(spending), `${named} named`).toBe(c.shown.expense);
      expect(spending.filter((p) => p.kind === 'category').length).toBeLessThanOrEqual(named);
      expect(all.every((p) => p.shown > 0)).toBe(true);
      if (c.result === 'KEPT' || c.result === 'KEPT_AT_LEAST') {
        expect(sum(all), `${named} named, with what was kept`).toBe(c.shown.income);
        expect(barTotal(f)).toBe(c.shown.income);
      }
    }
  });
});

describe('the headline', () => {
  it('gives its amounts apart from the words, for counting up', () => {
    const f = flow({ shown: { income: 145000, expense: 78554, kept: 66446, leftOver: 66446 } });
    expect(headlineParts(f)).toEqual([
      { text: 'You kept ' }, { text: '₹66,446', amount: 66446 }, { text: ' of the ' }, { text: '₹1,45,000', amount: 145000 },
      { text: ' that came in.' },
    ]);
  });

  it('never says ₹0 was spent when one sender has money waiting and money counted', () => {
    expect(headline(flow({ result: 'UNSETTLED', shown: { income: 20000, uncounted: 5000, kept: 20000, leftOver: 20000 } })))
      .toBe("Money came in, but some of it isn't counted yet.");
  });

  it('says nothing for a result this app does not know yet', () => {
    const later = 'ADDED_LATER' as MoneyFlowResult;
    expect(headline(flow({ result: later }))).toBe('');
    expect(trendLabel({ month: '2026-11', income: 0, expense: 0, transactionCount: 0, complete: true, result: later, shown: flow().shown })).toBe('');
  });

  it('says a month with only an investment is still going', () => {
    expect(headline(flow({ month: '2026-12', result: 'INVESTED_ONLY', reach: reach({ code: 'ONGOING' }), shown: { invested: 20000, leftOver: -20000 } })))
      .toBe("So far in December, you've invested ₹20,000. No income or spending in these statements.");
  });
});

describe('the parts of the bar', () => {
  const kinds = (f: MoneyFlow) => parts(f, 3).map((p) => p.kind);

  it('splits what was kept only when the investment is smaller than it', () => {
    expect(kinds(flow({ shown: { income: 100, invested: 40, kept: 100, leftOver: 60 } }))).toEqual(['invested', 'leftOver']);
    expect(kinds(flow({ shown: { income: 100, invested: 100, kept: 100 } }))).toEqual(['kept']);
    expect(kinds(flow({ shown: { income: 100, invested: 140, kept: 100, leftOver: -40 } }))).toEqual(['kept']);
    expect(kinds(flow({ shown: { income: 100, kept: 100, leftOver: 100 } }))).toEqual(['kept']);
  });

  it('gives how far over the month ran, less the money that may still cover it', () => {
    const over = (f: MoneyFlow) => parts(f, 3).find((p) => p.kind === 'over')?.shown;
    expect(over(flow({ result: 'OVERSPENT', shown: { income: 60000, expense: 72500, kept: -12500 } }))).toBe(12500);
    expect(over(flow({ result: 'OVERSPENT_AT_LEAST', shown: { income: 10000, expense: 90000, uncounted: 30000, kept: -80000 } }))).toBe(50000);
    expect(over(flow({ result: 'UNSETTLED', shown: { income: 10000, expense: 40000, uncounted: 30000, kept: -30000 } }))).toBeUndefined();
  });

  it('carries what came back to a category, and to the rest as a whole', () => {
    const f = flow({
      result: 'NO_INCOME', shown: { expense: 600, kept: -600 },
      categories: [300, 200, 100].map((shown, i) => ({ id: `${i}`, name: `C${i}`, amount: shown, shown, givenBack: 10, givenBackShown: 10 })),
    });
    expect(parts(f, 1)).toEqual([
      { key: '0', id: '0', name: 'C0', shown: 300, givenBackShown: 10, kind: 'category' },
      { key: 'rest', id: null, name: 'The rest', shown: 300, givenBackShown: 20, kind: 'rest' },
    ]);
  });

  it('keeps two categories of one name apart, and money with no category', () => {
    const f = flow({
      result: 'NO_INCOME', shown: { expense: 6, kept: -6 },
      categories: ['a', 'b', null].map((id, i) => ({ id, name: id ? 'Food' : 'Uncategorized', amount: 2 + i - i, shown: 2, givenBack: 0, givenBackShown: 0 })),
    });
    const keys = parts(f, 3).map((p) => p.key);
    expect(new Set(keys).size).toBe(3);
  });

  it('has no bar where there is nothing to divide', () => {
    expect(barTotal(flow({ result: 'NOTHING' }))).toBeNull();
    expect(barTotal(flow({ result: 'INVESTED_ONLY', shown: { invested: 5 } }))).toBeNull();
    expect(barTotal(flow({ result: 'UNSETTLED', shown: { uncounted: 5 } }))).toBeNull();
    expect(barTotal(flow({ result: 'OVERSPENT', shown: { income: 1, expense: 5 } }))).toBe(5);
  });
});

describe('how far the statements reach', () => {
  it('says the date, and never that a month is complete', () => {
    expect(reachLine(reach())).toBe('3 tracked accounts · Statements through 30 Nov');
    expect(reachLine(reach({ trackedAccounts: 1 }))).toBe('1 tracked account · Statements through 30 Nov');
  });

  it('names the account that stops earlier', () => {
    const behind = [{ accountId: 'a', name: 'HDFC Card', through: '2026-12-08' }];
    expect(reachLine(reach({ code: 'ONGOING', through: '2026-12-12', behind })))
      .toBe('3 tracked accounts · Through 12 Dec, HDFC Card through 8 Dec');
    expect(reachLine(reach({ code: 'ONGOING', through: '2026-12-12', behind: [...behind, { accountId: 'b', name: 'SBI', through: '2026-12-09' }] })))
      .toBe('3 tracked accounts · Through 12 Dec, HDFC Card through 8 Dec and 1 more');
    // The only account: it is the one that stops, so it is not set against itself.
    expect(reachLine(reach({ code: 'STATEMENTS_MISSING', through: '2026-12-08', trackedAccounts: 1, behind })))
      .toBe('1 tracked account · Statements through 8 Dec');
  });

  it('says how many accounts cannot be checked', () => {
    expect(reachLine(reach({ code: 'UNKNOWN', unchecked: ['Cash Wallet'] })))
      .toBe("3 tracked accounts · Statements through 30 Nov · 1 can't be checked");
    expect(reachLine(reach({ code: 'UNKNOWN', through: null, trackedAccounts: 1, unchecked: ['Cash Wallet'] })))
      .toBe("1 tracked account · 1 can't be checked");
  });

  it('says nothing with no accounts', () => {
    expect(reachLine(reach({ trackedAccounts: 0, through: null }))).toBe('');
  });
});

describe('notes', () => {
  const text = (f: MoneyFlow) => notes(f).map((n) => n.text);

  it('money not counted yet, with its main reason', () => {
    const f = flow({ result: 'KEPT_AT_LEAST', uncountedReason: 'PERSON_INFLOW', shown: { income: 100000, expense: 90000, uncounted: 80000, kept: 10000 } });
    expect(notes(f)).toEqual([{
      kind: 'uncounted', text: "₹80,000 more came in and isn't counted yet. Mostly money received from people.", action: 'Tell us what it is',
    }]);
    expect(text(flow({ result: 'UNSETTLED', uncountedReason: 'A_REASON_ADDED_LATER', shown: { uncounted: 5000 } })))
      .toEqual(["₹5,000 came in and isn't counted yet."]);
  });

  it('a statement that stops early, in a finished month and in one still going', () => {
    const behind = [{ accountId: 'a', name: 'HDFC Card', through: '2026-12-08' }, { accountId: 'b', name: 'SBI', through: '2026-12-09' }];
    expect(notes(flow({ month: '2026-12', reach: reach({ code: 'ONGOING', behind: behind.slice(0, 1) }) }))).toEqual([
      { kind: 'missing', text: "HDFC Card's statements stop on 8 Dec. These figures may change.", action: 'Import it' },
    ]);
    expect(notes(flow({ month: '2026-12', reach: reach({ code: 'STATEMENTS_MISSING', behind }) }))).toEqual([
      { kind: 'missing', text: "HDFC Card's statements stop on 8 Dec, and 1 more stops early. These figures may change.", action: 'Import them' },
    ]);
    expect(notes(flow({ reach: reach({ code: 'STATEMENTS_MISSING' }) }))).toEqual([
      { kind: 'missing', text: 'Some of November\'s statements are missing. These figures may change.', action: 'Import them' },
    ]);
    expect(notes(flow({ month: '2026-12', reach: reach({ code: 'ONGOING' }) }))).toEqual([]);
  });

  it('an account with no statement dates', () => {
    expect(text(flow({ reach: reach({ code: 'UNKNOWN', unchecked: ['Cash Wallet'] }) })))
      .toEqual(["Cash Wallet has no statement dates, so we can't tell whether every payment is here."]);
    expect(text(flow({ reach: reach({ code: 'UNKNOWN', unchecked: ['Cash Wallet', 'SBI', 'HDFC'] }) })))
      .toEqual(["Cash Wallet and 2 more have no statement dates, so we can't tell whether every payment is here."]);
  });

  it('an investment the bar does not show', () => {
    const invested = (result: MoneyFlowResult, shown: Partial<MoneyFlowShown>) => text(flow({ result, shown: { invested: 40000, ...shown } }));
    expect(invested('OVERSPENT', { income: 10, expense: 20, kept: -10 })).toEqual(["₹40,000 went into investments. It isn't counted as spending."]);
    expect(invested('KEPT', { income: 90000, expense: 60003, kept: 29997 }))
      .toEqual(["₹40,000 went into investments, more than you kept, so part of it came from other money. It isn't counted as spending."]);
    expect(invested('KEPT', { income: 40000, kept: 40000 })).toEqual(["₹40,000 went into investments. It isn't counted as spending."]);
    // What was kept can still turn out larger, so it is not called less than the investment.
    expect(text(flow({ result: 'KEPT_AT_LEAST', shown: { income: 50000, expense: 40000, uncounted: 1, invested: 40000, kept: 10000 } }))[1])
      .toBe("₹40,000 went into investments. It isn't counted as spending.");
    expect(invested('KEPT', { income: 50000, kept: 50000 }), 'a part of the bar').toEqual([]);
    expect(invested('INVESTED_ONLY', {}), 'the headline already says it').toEqual([]);
  });
});

describe('a month in the trend', () => {
  it.each<[MoneyFlowResult, Partial<MoneyFlowShown>, string]>([
    ['KEPT', { kept: 10000 }, '₹10,000 kept'],
    ['KEPT_AT_LEAST', { kept: 10000, uncounted: 5 }, '₹10,000+ kept'],
    ['EVEN', {}, 'all spent'],
    ['OVERSPENT', { kept: -12500 }, '₹12,500 over'],
    ['OVERSPENT_AT_LEAST', { kept: -80000, uncounted: 30000 }, '₹50,000+ over'],
    ['UNSETTLED', { kept: 5, uncounted: 5 }, 'not settled'],
    ['NO_INCOME', { expense: 5, kept: -5 }, 'no income'],
    ['INVESTED_ONLY', { invested: 20000 }, '₹20,000 invested'],
    ['NOTHING', {}, 'nothing moved'],
  ])('%s', (result, shown, label) => {
    const point = { month: '2026-11', income: 0, expense: 0, transactionCount: 0, complete: true };
    expect(trendLabel({ ...point, result, shown: flow({ shown }).shown })).toBe(label);
    expect(trendLabel(point), 'an older server').toBe('');
  });
});

it('the phone app says exactly the same', () => {
  // Read as text, not imported: the web CI job installs no mobile dependencies.
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ').trim();
  expect(code(read('../../../mobile/src/lib/moneyFlow.ts'))).toBe(code(read('./moneyFlow.ts')));
});
