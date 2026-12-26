// The one sample month the home page tells its story with. Only the rows, the opening balance,
// the held row, the budget, the month cards and the category rows are written down here; every
// other figure the page shows is worked out from them below, so no number is typed twice and the
// sums cannot drift apart. Everything here is invented for illustration: no customer's data.

export interface SampleRow {
  day: number;
  name: string;
  /** Rupees. Money in is positive, a payment is negative. */
  amount: number;
  /** A category the product ships (DefaultCategories.java); the test checks each name. */
  category: string;
  /** The statement lifts these rows towards the visitor on the first screen. */
  lifted?: true;
  /** How the payment reads inside a sentence, where that differs from its name. */
  spoken?: string;
}

const MONTH = 'August';
const YEAR = 2026;
const LAST_DAY = 31;

export const SAMPLE_PERIOD = `1 to ${LAST_DAY} ${MONTH} ${YEAR}`;
export const OPENING_BALANCE = 42180;

export const SAMPLE_ROWS: readonly SampleRow[] = [
  { day: 1, name: 'Salary credit', amount: 124500, category: 'Salary' },
  { day: 3, name: 'House rent', amount: -28000, category: 'Rent', spoken: 'house rent' },
  { day: 5, name: 'Electricity bill', amount: -1780, category: 'Utilities' },
  { day: 8, name: 'Swiggy', amount: -860, category: 'Dining', lifted: true },
  { day: 10, name: 'School fees', amount: -18500, category: 'Education' },
  { day: 11, name: 'Amazon Pay', amount: -2450, category: 'Shopping', lifted: true },
  { day: 14, name: 'Grocery store', amount: -6420, category: 'Groceries' },
  { day: 17, name: 'Petrol pump', amount: -1500, category: 'Transport' },
  { day: 20, name: 'Netflix', amount: -649, category: 'Subscriptions', lifted: true },
  { day: 22, name: 'Flight tickets', amount: -9800, category: 'Travel', lifted: true },
  { day: 26, name: 'Family dinner', amount: -3240, category: 'Dining', spoken: 'a family dinner' },
  { day: 31, name: 'Interest credit', amount: 312, category: 'Interest & Cashback' },
];

/** The row the Check step holds back before reading on. */
export const HELD_ROW = 6;

export const STATEMENT_LABELS = {
  opening: 'Opening balance',
  closing: 'Closing balance',
  count: (n: number) => `${n} transactions`,
  /** Column names, read out by screen readers and not drawn: the statement shows no header row. */
  columns: ['Date', 'Details', 'Amount', 'Balance'],
};

/** "1,24,812": the rounded value with Indian digit grouping, as a statement prints it. */
export function grouped(n: number): string {
  return Math.round(n).toLocaleString('en-IN');
}

/** "₹1,24,812". */
export function rupees(n: number): string {
  return `₹${grouped(n)}`;
}

// A real minus sign, not a hyphen: it is as wide as the plus, so signed amounts line up.
const sign = (n: number) => (n > 0 ? '+' : '\u2212');

/** "+1,24,500" or "−28,000": money in and money out in a statement row. */
export function signedGrouped(n: number): string {
  return `${sign(n)}${grouped(Math.abs(n))}`;
}

/** "+₹312" or "−₹649". */
export function signedRupees(n: number): string {
  return `${sign(n)}${rupees(Math.abs(n))}`;
}

/** "01 Aug": a row's date as the statement prints it. */
export function rowDate(day: number): string {
  return `${String(day).padStart(2, '0')} ${MONTH.slice(0, 3)}`;
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
const indexes = SAMPLE_ROWS.map((_, i) => i);
const payments = indexes.filter((i) => SAMPLE_ROWS[i].amount < 0);
const credits = indexes.filter((i) => SAMPLE_ROWS[i].amount > 0);

const moneyIn = sum(credits.map((i) => SAMPLE_ROWS[i].amount));
const spent = -sum(payments.map((i) => SAMPLE_ROWS[i].amount));
let running = OPENING_BALANCE;
const balances = SAMPLE_ROWS.map((r) => (running += r.amount));

export const TOTALS = {
  moneyIn,
  spent,
  kept: moneyIn - spent,
  closing: balances[balances.length - 1],
  balances: balances as readonly number[],
};

// Spending by category, largest first. The four largest get their own part of the bar.
const NAMED_PARTS = 4;
const byCategory = new Map<string, number[]>();
for (const i of payments) {
  const rows = byCategory.get(SAMPLE_ROWS[i].category) ?? [];
  rows.push(i);
  byCategory.set(SAMPLE_ROWS[i].category, rows);
}
const spentOn = (rows: readonly number[]) => -sum(rows.map((i) => SAMPLE_ROWS[i].amount));
const categoriesBySize = [...byCategory.entries()]
  .map(([name, rows]) => ({ name, rows, amount: spentOn(rows) }))
  .sort((a, b) => b.amount - a.amount);

export interface BarPart {
  name: string;
  amount: number;
  /** Indexes into SAMPLE_ROWS. */
  rows: readonly number[];
}

const restRows = categoriesBySize.slice(NAMED_PARTS).flatMap((c) => c.rows);

/** The money bar: the four largest spending categories, everything else spent, and what was kept. */
export const BAR_PARTS: readonly BarPart[] = [
  ...categoriesBySize.slice(0, NAMED_PARTS).map(({ name, amount, rows }) => ({ name, amount, rows })),
  { name: 'The rest', amount: spentOn(restRows), rows: restRows },
  { name: 'Kept', amount: TOTALS.kept, rows: credits },
];

/** How many different categories the twelve rows fall into, money in included. */
export const DISTINCT_CATEGORIES = new Set(SAMPLE_ROWS.map((r) => r.category)).size;

/** The bar part each row belongs to, by row index. */
export const PART_OF_ROW: readonly number[] = SAMPLE_ROWS.map((_, row) =>
  BAR_PARTS.findIndex((part) => part.rows.includes(row)),
);

/**
 * The text colour of a row's category tag, by bar part: the tag is filled with its part's colour,
 * and only the darkest grey needs light text. homeColours.test.ts measures each pair.
 */
export const TAG_TEXT: readonly ('ink' | 'light')[] = ['ink', 'ink', 'ink', 'ink', 'light', 'ink'];

/**
 * Where each payment lands in the bar, in landing order: categories by size, a category's payments
 * together. `x` and `w` are fractions of the money that came in. `last` marks the payment that
 * closes a part, so the film can leave a wider gap after it.
 */
export const BAR_LANDING: readonly { row: number; part: number; x: number; w: number; last: boolean }[] = (() => {
  const out: { row: number; part: number; x: number; w: number; last: boolean }[] = [];
  let edge = 0;
  categoriesBySize.forEach((category, ci) => {
    category.rows.forEach((row, k) => {
      const w = -SAMPLE_ROWS[row].amount / moneyIn;
      const closesCategory = k === category.rows.length - 1;
      const closesPart = ci < NAMED_PARTS || ci === categoriesBySize.length - 1;
      out.push({ row, part: Math.min(ci, NAMED_PARTS), x: edge, w, last: closesCategory && closesPart });
      edge += w;
    });
  });
  return out;
})();

export const SAMPLE_BUDGET = { category: 'Dining', limit: 6000 };

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];
const spoken = (i: number) => SAMPLE_ROWS[i].spoken ?? SAMPLE_ROWS[i].name;
const budgetRows = byCategory.get(SAMPLE_BUDGET.category) ?? [];
const budgetSpent = spentOn(budgetRows);
const largest = payments.reduce((a, b) => (SAMPLE_ROWS[b].amount < SAMPLE_ROWS[a].amount ? b : a));

/**
 * The sample answers Ask Fyn shows, in the order of `askFyn.examples` in landing-config.ts. Each is
 * an amount, an optional word after it, and one line under it.
 */
export const SAMPLE_ANSWERS: readonly { amount: number; suffix: string; line: string }[] = [
  { amount: TOTALS.closing, suffix: '', line: `In your one tracked account, as of ${LAST_DAY} ${MONTH}.` },
  {
    amount: TOTALS.spent,
    suffix: '',
    line: `Across ${payments.length} payments in ${MONTH}. The largest was ${spoken(largest)}.`,
  },
  {
    amount: budgetSpent,
    suffix: '',
    line: `${COUNT_WORDS[budgetRows.length]} payments: ${budgetRows.map(spoken).join(' and ')}.`,
  },
  {
    amount: SAMPLE_BUDGET.limit - budgetSpent,
    suffix: ' left',
    line: `${SAMPLE_BUDGET.category} is at ${rupees(budgetSpent)} of ${rupees(SAMPLE_BUDGET.limit)} for ${MONTH}.`,
  },
];

/** The payee every month card repeats: corrected once in the first month, filled in after. */
export const RECURRING_PAYEE = 'Tea stall';
/** The category the customer gives that payee in the first month. */
export const RECURRING_CATEGORY = 'Dining';

export const MONTH_CARDS: readonly { month: string; teaStall: number; others: readonly [string, number][] }[] = [
  { month: 'August', teaStall: 640, others: [['Bus pass', 500], ['Cinema', 720]] },
  { month: 'September', teaStall: 815, others: [['Bookshop', 435], ['Pharmacy', 280]] },
  { month: 'October', teaStall: 590, others: [['Metro card', 300], ['Florist', 450]] },
  { month: 'November', teaStall: 720, others: [['Taxi', 380], ['Bakery', 260]] },
  { month: 'December', teaStall: 905, others: [['Gift shop', 1150], ['Bus pass', 500]] },
  { month: 'January', teaStall: 680, others: [['Stationery', 340], ['Metro card', 300]] },
];

/** Two rows of built-in category names for the drifting strip. */
export const CATEGORY_ROWS: readonly [readonly string[], readonly string[]] = [
  ['Groceries', 'Dining', 'Rent', 'Utilities', 'Transport', 'Shopping'],
  ['Health', 'Education', 'Subscriptions', 'Travel', 'Insurance', 'Entertainment'],
];

/**
 * Drawn in the People tile of the features block: three invented people and what is open with
 * each, largest first, as the product's own People screen lists them. `in` is money owed to the
 * visitor, `out` money the visitor owes.
 */
export const MORE_PEOPLE: readonly (readonly [name: string, state: string, tone: 'in' | 'out'])[] = [
  ['Ananya', `owes you ${rupees(1850)}`, 'in'],
  ['Meenal', `you owe ${rupees(1200)}`, 'out'],
  ['Kabir', `owes you ${rupees(600)}`, 'in'],
];

/**
 * Drawn in the Budgets tile: three built-in categories, what was spent, the month's limit, and
 * the two as the row says them. All three are under their limit: the tile's bars stop short of the
 * mark that stands for the limit.
 */
export const MORE_BUDGETS: readonly (readonly [category: string, spent: number, limit: number, said: string])[] = (
  [
    ['Groceries', 6240, 8000],
    ['Transport', 1380, 2500],
    ['Shopping', 3720, 4000],
  ] as const
).map(([category, spent, limit]) => [category, spent, limit, `${rupees(spent)} of ${rupees(limit)}`] as const);
