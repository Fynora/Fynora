import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as m from './sampleMonth';
import { askFyn } from '../landing-config';

describe('sample month', () => {
  it('adds up', () => {
    expect(m.SAMPLE_ROWS).toHaveLength(12);
    expect(m.OPENING_BALANCE).toBe(42180);
    expect(m.TOTALS.moneyIn).toBe(124812);
    expect(m.TOTALS.spent).toBe(73199);
    expect(m.TOTALS.kept).toBe(51613);
    expect(m.TOTALS.closing).toBe(93793);
    expect(m.TOTALS.balances).toHaveLength(12);
    expect(m.TOTALS.balances[5]).toBe(115090);
    expect(m.TOTALS.balances[11]).toBe(m.TOTALS.closing);
    expect(m.SAMPLE_ROWS[m.HELD_ROW].day).toBe(14);
  });

  it('keeps the rows in date order inside one month', () => {
    const days = m.SAMPLE_ROWS.map((r) => r.day);
    expect(days).toEqual([...days].sort((a, b) => a - b));
    expect(Math.min(...days)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...days)).toBeLessThanOrEqual(31);
    expect(m.SAMPLE_PERIOD).toBe('1 to 31 August 2026');
  });

  it('splits the bar into parts that add up to the money that came in', () => {
    expect(m.BAR_PARTS.map((p) => [p.name, p.amount])).toEqual([
      ['Rent', 28000],
      ['Education', 18500],
      ['Travel', 9800],
      ['Groceries', 6420],
      ['The rest', 10479],
      ['Kept', 51613],
    ]);
    expect(m.BAR_PARTS.reduce((s, p) => s + p.amount, 0)).toBe(m.TOTALS.moneyIn);
    // every row belongs to exactly one part
    expect(m.BAR_PARTS.flatMap((p) => p.rows).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('lands every payment in the bar, side by side, in its own part', () => {
    expect(m.BAR_LANDING).toHaveLength(10);
    let edge = 0;
    for (const b of m.BAR_LANDING) {
      expect(b.x).toBeCloseTo(edge, 10);
      expect(b.w).toBeCloseTo(-m.SAMPLE_ROWS[b.row].amount / m.TOTALS.moneyIn, 10);
      expect(m.BAR_PARTS[b.part].rows).toContain(b.row);
      edge = b.x + b.w;
    }
    expect(edge).toBeCloseTo(m.TOTALS.spent / m.TOTALS.moneyIn, 10);
    // the last payment of each named part and of the whole list closes its part
    expect(m.BAR_LANDING.filter((b) => b.last).map((b) => b.part)).toEqual([0, 1, 2, 3, 4]);
    expect(m.BAR_LANDING[m.BAR_LANDING.length - 1].last).toBe(true);
  });

  it('answers the four questions the copy file asks, from the data', () => {
    expect(m.SAMPLE_ANSWERS).toHaveLength(askFyn.examples.length);
    expect(m.SAMPLE_ANSWERS.map((a) => m.rupees(a.amount) + a.suffix)).toEqual([
      '₹93,793',
      '₹73,199',
      '₹4,100',
      '₹1,900 left',
    ]);
    expect(m.SAMPLE_ANSWERS.map((a) => a.line)).toEqual([
      'In your one tracked account, as of 31 August.',
      'Across 10 payments in August. The largest was house rent.',
      'Two payments: Swiggy and a family dinner.',
      'Dining is at ₹4,100 of ₹6,000 for August.',
    ]);
    expect(m.SAMPLE_BUDGET).toEqual({ category: 'Dining', limit: 6000 });
  });

  it('shows six months, one payee in each', () => {
    expect(m.MONTH_CARDS.map((c) => c.month)).toEqual([
      'August',
      'September',
      'October',
      'November',
      'December',
      'January',
    ]);
    for (const c of m.MONTH_CARDS) {
      expect(c.teaStall).toBeGreaterThan(0);
      expect(c.others).toHaveLength(2);
    }
    expect(m.RECURRING_PAYEE).toBe('Tea stall');
  });

  it('uses only category names the product ships', () => {
    const java = fs.readFileSync(
      path.resolve(process.cwd(), '../backend/src/main/java/com/finora/util/DefaultCategories.java'),
      'utf8',
    );
    expect(m.CATEGORY_ROWS.map((r) => r.length)).toEqual([6, 6]);
    const used = new Set([...m.SAMPLE_ROWS.map((r) => r.category), ...m.CATEGORY_ROWS.flat(), m.SAMPLE_BUDGET.category]);
    for (const name of used) expect(java, name).toContain(`"${name}"`);
  });

  it('formats rupees with Indian grouping', () => {
    expect(m.rupees(124812)).toBe('₹1,24,812');
    expect(m.rupees(0)).toBe('₹0');
    expect(m.rupees(649.6)).toBe('₹650');
  });

  it('writes amounts the way a statement and a list do', () => {
    expect(m.grouped(124500)).toBe('1,24,500');
    expect(m.signedGrouped(124500)).toBe('+1,24,500');
    expect(m.signedGrouped(-28000)).toBe('\u221228,000');
    expect(m.signedRupees(312)).toBe('+₹312');
    expect(m.signedRupees(-649)).toBe('\u2212₹649');
    expect(m.rowDate(1)).toBe('01 Aug');
    expect(m.rowDate(31)).toBe('31 Aug');
  });

  it('knows the bar part of every row and the text colour of each tag', () => {
    expect(m.PART_OF_ROW).toEqual([5, 0, 4, 4, 1, 4, 3, 4, 4, 2, 4, 5]);
    expect(m.TAG_TEXT).toHaveLength(m.BAR_PARTS.length);
    expect(m.DISTINCT_CATEGORIES).toBe(11);
  });

  it('files the repeating payee under a category the strip also shows', () => {
    expect(m.RECURRING_CATEGORY).toBe('Dining');
    expect(m.CATEGORY_ROWS.flat()).toContain(m.RECURRING_CATEGORY);
  });

  it('labels the statement', () => {
    expect(m.STATEMENT_LABELS.opening).toBe('Opening balance');
    expect(m.STATEMENT_LABELS.closing).toBe('Closing balance');
    expect(m.STATEMENT_LABELS.count(12)).toBe('12 transactions');
    expect(m.STATEMENT_LABELS.columns).toEqual(['Date', 'Details', 'Amount', 'Balance']);
  });
});
