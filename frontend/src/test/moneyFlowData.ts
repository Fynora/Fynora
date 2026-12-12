import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MoneyFlow, MoneyFlowResult, MoneyFlowShown, MonthReach, MonthReachCode } from '../types';

/** Made-up months for the dashboard's tests. Not a test file itself. */

export interface FlowCase {
  name: string; month: string; reachCode: MonthReachCode; categories: string[]; result: MoneyFlowResult;
  shown: MoneyFlowShown; shownCategories: number[]; headline: string;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The same file holds the server and the phone to these answers. */
export const FLOW_CASES: FlowCase[] = JSON.parse(
  readFileSync(resolve(here, '../../../backend/src/test/resources/money-flow-cases.json'), 'utf8'));

export const reachOf = (over: Partial<MonthReach> = {}): MonthReach => ({
  code: 'REACHES_END', from: '2026-11-01', through: '2026-11-30', trackedAccounts: 3, behind: [], unchecked: [], ...over,
});

export function flowOf(over: Partial<Omit<MoneyFlow, 'shown'>> & { shown?: Partial<MoneyFlowShown> } = {}): MoneyFlow {
  const shown: MoneyFlowShown = { income: 0, expense: 0, uncounted: 0, invested: 0, kept: 0, leftOver: 0, ...over.shown };
  return {
    month: '2026-11', result: 'KEPT', reach: reachOf(), income: shown.income, expense: shown.expense, kept: shown.kept,
    uncounted: shown.uncounted, uncountedCount: shown.uncounted > 0 ? 1 : 0, uncountedReason: null, invested: shown.invested,
    categories: [], ...over, shown,
  };
}

/** A category id as the server sends it: the ledger refuses anything else. */
export const categoryId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const categoryOf = (n: number, name: string, shown: number, givenBackShown = 0) =>
  ({ id: categoryId(n), name, amount: shown, shown, givenBack: givenBackShown, givenBackShown });

export const flowFromCase = (c: FlowCase): MoneyFlow => flowOf({
  month: c.month, result: c.result, reach: reachOf({ code: c.reachCode }), shown: c.shown,
  categories: c.shownCategories.map((shown, i) => ({ ...categoryOf(i + 1, `Category ${i + 1}`, shown), amount: Number(c.categories[i]) })),
});

/** An ordinary month: five categories and a rest, some of it invested, ₹380 back on the groceries. */
export const november = flowOf({
  shown: { income: 145000, expense: 78554, invested: 20000, kept: 66446, leftOver: 46446 },
  categories: [
    categoryOf(1, 'Rent', 32000), categoryOf(2, 'Groceries', 14820, 380), categoryOf(3, 'Dining', 9640),
    categoryOf(4, 'Shopping', 8215), categoryOf(5, 'Fuel', 6400), categoryOf(6, 'Medical', 4300), categoryOf(7, 'Travel', 3179),
  ],
});

export const october = flowOf({
  month: '2026-10', reach: reachOf({ from: '2026-10-01', through: '2026-10-31' }),
  shown: { income: 100000, expense: 90000, kept: 10000, leftOver: 10000 },
  categories: [categoryOf(1, 'Rent', 32000), categoryOf(6, 'Medical', 58000)],
});
