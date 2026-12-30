/**
 * Budget pace: every number and status line the Budgets screen shows, worked out from the five
 * fields GET /api/v1/budgets returns plus today's date. No React and no imports, on purpose: this
 * file is copied byte for byte to mobile/src/lib/budgetPace.ts, and a mobile test fails if the two
 * ever differ, so web and phone always say the same thing.
 *
 * Design: docs/superpowers/specs/2026-11-17-budgets-redesign-design.md ("The numbers").
 *
 * The forecast is a straight line (spent so far / days gone x days in month). It overstates a month
 * with one big early payment, which is why every sentence built from it says "at this pace".
 *
 * Spending is only known as far as the customer's statements reach (each budget's
 * spendRecordedThrough). When that stops short of today, the pace runs over the days the figures
 * cover, and nothing promises a safe amount per day: the spend since then is unknown.
 */

export type BudgetGroup = 'over' | 'heading-over' | 'on-track';

export interface MonthClock {
  dayOfMonth: number;
  daysInMonth: number;
  /** Days after today. Today counts as time already spent, so the last day has 0 left. */
  daysLeft: number;
  /** dayOfMonth / daysInMonth: where the pace marker sits on each bar. */
  monthFrac: number;
  /** "30 Nov" */
  monthEndLabel: string;
  /** "November 2026" */
  monthLabel: string;
  /** Days of this month the spend figures cover: dayOfMonth when they are current, fewer when the
   *  statements stop earlier, 0 when nothing this month is recorded yet. The forecast runs over these. */
  recordedDays: number;
  /** "10 Nov": where the figures stop, when that is more than RECORDED_GRACE_DAYS before today.
   *  Null when they are current, or when there is nothing to tell (no imported statement). */
  recordedThroughLabel: string | null;
}

export interface BudgetPace {
  spentFrac: number;
  /** For several budgets (overallPace), the room left in the budgets that have some: one budget's
   *  overspend does not use up another's limit. */
  remaining: number;
  /** Rounded down, so following it never tips a budget over. 0 when over, on the last day, or when
   *  the figures stop short of today. For several budgets, the sum of each one's. */
  safePerDay: number;
  forecast: number;
  overBy: number;
  forecastOverBy: number;
  group: BudgetGroup;
}

export interface PaceCopy {
  main: string;
  sub: string;
}

type Money = (n: number) => string;

interface SpendAndLimit {
  spentThisMonth: number;
  monthlyLimit: number;
}

/** A statement downloaded today usually runs to yesterday; only a gap longer than this is told. */
export const RECORDED_GRACE_DAYS = 2;

export const GROUP_LABEL: Record<BudgetGroup, string> = {
  over: 'Over',
  'heading-over': 'Heading over at this pace',
  'on-track': 'On track',
};

const GROUP_ORDER: BudgetGroup[] = ['over', 'heading-over', 'on-track'];

/** "1 day", "13 days". */
export function dayCount(n: number): string {
  return `${n} ${n === 1 ? 'day' : 'days'}`;
}

/** budgets.monthly_limit is NUMERIC(14,2); the API refuses anything larger or finer. */
const MAX_LIMIT = 999_999_999_999.99;
// Grouped digits always end in three: "12,50" is a decimal comma or a typo, not 1,250.
const LIMIT_FORMAT = /^(\d+|\d{1,3}(,\d{2,3})*,\d{3})?(\.\d*)?$/;

/**
 * The limit someone typed, or null if it isn't one. Digit grouping is fine ("10,000", "1,25,000");
 * "12,5" and "12,50" are refused rather than read as 125 and 1250, and so are forms Number() would
 * quietly accept ("1e5", "0x10"). Anything the API would refuse is refused here, where limitProblem
 * can explain it.
 */
export function parseLimit(text: string): number | null {
  const trimmed = text.trim();
  if (!LIMIT_FORMAT.test(trimmed) || limitProblem(trimmed)) return null;
  const value = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Why what was typed can't be a limit, in words; null when there is nothing specific to say. */
export function limitProblem(text: string): string | null {
  const trimmed = text.trim();
  if (!LIMIT_FORMAT.test(trimmed)) {
    return /^[\d,]*,[\d,]*(\.\d*)?$/.test(trimmed) ? 'Check the commas in this amount. For paise, use a point: 12.50.' : null;
  }
  if (/\.\d{3,}$/.test(trimmed)) return 'Enter the monthly limit with at most 2 decimal places.';
  return Number(trimmed.replace(/,/g, '')) > MAX_LIMIT ? 'Enter a smaller monthly limit.' : null;
}

/** 78. Never 100 before it is: a goal ₹300 short is not reached, and a budget with ₹30 left is not spent. */
export function wholePercent(fraction: number): number {
  const pct = Math.round(fraction * 100);
  return pct === 100 && fraction < 1 ? 99 : pct;
}

/** "78%". Capped, because a tiny limit against a large spend would otherwise overflow the ring. */
export function spentPercent(spentFrac: number): string {
  const pct = wholePercent(spentFrac);
  return pct > 999 ? '999%+' : `${pct}%`;
}

/** The list with a just-saved budget in place of its old copy, or added if it is new. */
export function withSavedBudget<T extends { id: string }>(budgets: T[], saved: T): T[] {
  return budgets.some((b) => b.id === saved.id)
    ? budgets.map((b) => (b.id === saved.id ? saved : b))
    : [...budgets, saved];
}

/** Saving a budget for a category that has one changes its limit, so New budget says so first. */
export function replaceLimitNote(categoryName: string, currentLimit: number, money: Money): string {
  return `${categoryName} already has a ${money(currentLimit)} budget. Saving replaces that limit.`;
}

/** Spent the whole limit, to the rupee shown: "₹0 over" would read like a glitch. */
function atLimit(p: BudgetPace): boolean {
  return Math.round(p.overBy) === 0;
}

/** "2026-11-10" (a LocalDate from the API) as local midnight; null for anything else. */
function parseDay(text: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/**
 * Today's place in the month, and how much of it the spend figures cover. `spendRecordedThrough`
 * is any budget's field of that name (the API sends the same date on every one).
 */
export function monthClock(today: Date, spendRecordedThrough?: string | null): MonthClock {
  const year = today.getFullYear();
  const month = today.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const dayOfMonth = today.getDate();
  const monthEnd = new Date(year, month, daysInMonth);
  const recorded = parseDay(spendRecordedThrough);
  const daysBehind = recorded ? Math.round((new Date(year, month, dayOfMonth).getTime() - recorded.getTime()) / 86_400_000) : 0;
  const behind = recorded !== null && daysBehind > RECORDED_GRACE_DAYS;
  let recordedDays = dayOfMonth;
  if (behind) recordedDays = recorded.getFullYear() === year && recorded.getMonth() === month ? recorded.getDate() : 0;
  return {
    dayOfMonth,
    daysInMonth,
    daysLeft: daysInMonth - dayOfMonth,
    monthFrac: dayOfMonth / daysInMonth,
    monthEndLabel: new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(monthEnd),
    monthLabel: new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(monthEnd),
    recordedDays,
    recordedThroughLabel: behind ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(recorded) : null,
  };
}

/** The line that says the figures stop short of today, or null when they don't. */
export function recordedNote(clock: MonthClock): string | null {
  if (!clock.recordedThroughLabel) return null;
  const head = clock.recordedDays > 0
    ? `Spending recorded up to ${clock.recordedThroughLabel}.`
    : `Nothing recorded for ${clock.monthLabel} yet: your statements reach ${clock.recordedThroughLabel}.`;
  return `${head} Import a newer statement to see this month's pace.`;
}

export function budgetPace(spent: number, limit: number, clock: MonthClock): BudgetPace {
  const remaining = limit - spent;
  const forecast = clock.recordedDays > 0 ? Math.round((spent / clock.recordedDays) * clock.daysInMonth) : Math.round(spent);
  const group: BudgetGroup = spent >= limit ? 'over' : forecast > limit ? 'heading-over' : 'on-track';
  const current = clock.recordedThroughLabel === null;
  return {
    spentFrac: limit > 0 ? spent / limit : 0,
    remaining,
    safePerDay: current && remaining > 0 && clock.daysLeft > 0 ? Math.floor(remaining / clock.daysLeft) : 0,
    forecast,
    overBy: Math.max(0, spent - limit),
    forecastOverBy: Math.max(0, forecast - limit),
    group,
  };
}

export function overallPace(budgets: SpendAndLimit[], clock: MonthClock): BudgetPace {
  const spent = budgets.reduce((sum, b) => sum + b.spentThisMonth, 0);
  const limit = budgets.reduce((sum, b) => sum + b.monthlyLimit, 0);
  if (limit <= 0) {
    // No budgets: nothing to be over. budgetPace would call 0-of-0 "over" (spent >= limit).
    return { spentFrac: 0, remaining: 0, safePerDay: 0, forecast: 0, overBy: 0, forecastOverBy: 0, group: 'on-track' };
  }
  // Each budget is its own limit: Food's overspend does not use up Travel's room. Summing the
  // totals said "₹0 a day safe, all of your budgets used" beside an untouched Travel budget.
  const each = budgets.map((b) => budgetPace(b.spentThisMonth, b.monthlyLimit, clock));
  const total = budgetPace(spent, limit, clock);
  const room = each.reduce((sum, p) => sum + Math.max(0, p.remaining), 0);
  const anyRoom = each.some((p) => p.group !== 'over');
  return {
    ...total,
    remaining: room,
    safePerDay: each.reduce((sum, p) => sum + p.safePerDay, 0),
    // Over only once every budget is; while any has room, the totals can still be heading over.
    group: !anyRoom ? 'over' : spent >= limit || total.forecast > limit ? 'heading-over' : 'on-track',
  };
}

export function groupBudgets<T extends SpendAndLimit>(
  budgets: T[],
  clock: MonthClock,
): { group: BudgetGroup; items: { budget: T; pace: BudgetPace }[] }[] {
  const withPace = budgets.map((budget) => ({ budget, pace: budgetPace(budget.spentThisMonth, budget.monthlyLimit, clock) }));
  const sortKey: Record<BudgetGroup, (p: BudgetPace) => number> = {
    over: (p) => p.overBy,
    'heading-over': (p) => p.forecastOverBy,
    'on-track': (p) => p.spentFrac,
  };
  return GROUP_ORDER.map((group) => ({
    group,
    items: withPace.filter((x) => x.pace.group === group).sort((a, b) => sortKey[group](b.pace) - sortKey[group](a.pace)),
  })).filter((g) => g.items.length > 0);
}

/** The budgets with the least of their limit left first, for a card that shows only a few. Equal shares go by
 *  the bigger limit, then by name, so the few do not change between two visits: on the 1st every share is zero.
 *  One with no limit has no share, so it goes last. A copy: the list given is left as it was. */
export function closestToLimit<T extends SpendAndLimit & { categoryName: string }>(budgets: T[]): T[] {
  const share = (b: T) => (b.monthlyLimit > 0 ? b.spentThisMonth / b.monthlyLimit : -1);
  return [...budgets].sort((a, b) => share(b) - share(a) || b.monthlyLimit - a.monthlyLimit || a.categoryName.localeCompare(b.categoryName));
}

export function describePace(p: BudgetPace, clock: MonthClock, money: Money): PaceCopy {
  if (p.group === 'over') {
    return { main: atLimit(p) ? 'Limit reached' : `${money(p.overBy)} over`, sub: `${money(0)} left to spend` };
  }
  if (clock.recordedThroughLabel) {
    // The spend since the figures stop is unknown, so no amount per day is promised.
    if (p.group === 'heading-over') return { main: `${money(p.remaining)} left`, sub: `Heading ${money(p.forecastOverBy)} over by ${clock.monthEndLabel}` };
    return { main: `${money(p.remaining)} left`, sub: clock.recordedDays === 0 ? 'Nothing recorded this month' : `About ${money(p.forecast)} by ${clock.monthEndLabel}` };
  }
  if (clock.daysLeft === 0) return { main: `Last day · ${money(p.remaining)} left`, sub: '' };
  if (p.group === 'heading-over') {
    return { main: `${money(p.safePerDay)} / day safe`, sub: `Heading ${money(p.forecastOverBy)} over by ${clock.monthEndLabel}` };
  }
  // "About ₹0 by 30 Nov" is true but reads like a glitch; say what it means.
  const sub = p.spentFrac === 0 ? 'Nothing spent yet' : `About ${money(p.forecast)} by ${clock.monthEndLabel}`;
  return { main: `${money(p.safePerDay)} / day safe`, sub };
}

export function paceA11yLabel(name: string, spent: number, limit: number, p: BudgetPace, clock: MonthClock, money: Money): string {
  const head = `${name}: ${money(spent)} spent of ${money(limit)}. `;
  if (p.group === 'over') return atLimit(p) ? `${head}Limit reached.` : `${head}${money(p.overBy)} over budget.`;
  if (clock.recordedThroughLabel) {
    const left = `${head}${money(p.remaining)} left as of ${clock.recordedThroughLabel}.`;
    return p.group === 'heading-over' ? `${left} Heading ${money(p.forecastOverBy)} over by ${clock.monthEndLabel}.` : left;
  }
  if (clock.daysLeft === 0) return `${head}Last day, ${money(p.remaining)} left.`;
  const daily = `${money(p.safePerDay)} a day safe for ${dayCount(clock.daysLeft)}.`;
  if (p.group === 'heading-over') return `${head}${daily} Heading ${money(p.forecastOverBy)} over by ${clock.monthEndLabel}.`;
  return `${head}${daily}`;
}

/** The hero card as one sentence for a screen reader. */
export function overallSummary(spent: number, limit: number, p: BudgetPace, clock: MonthClock, money: Money): string {
  let daily = `${money(p.safePerDay)} a day safe for ${dayCount(clock.daysLeft)}.`;
  if (p.group === 'over') daily = atLimit(p) ? 'All of your budgets used.' : `${money(p.overBy)} over your budgets.`;
  else if (clock.recordedThroughLabel) daily = `${money(p.remaining)} left in your budgets as of ${clock.recordedThroughLabel}.`;
  else if (clock.daysLeft === 0) daily = `Last day, ${money(p.remaining)} left.`;
  return `${money(spent)} spent of ${money(limit)}. ${daily} At this pace ${money(p.forecast)} by ${clock.monthEndLabel}.`;
}
