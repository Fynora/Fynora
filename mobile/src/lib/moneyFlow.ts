import type { ReportTrendPoint } from '../api/endpoints';
import type { MoneyFlow, MonthReach } from '../types';

// What a month came to, in words and in parts. The server decides the result and the whole rupees to show
// (MoneyFlowMath); this only chooses sentences and layout from them, and never compares amounts to decide a state.
// The web app keeps the same code in frontend/src/lib/moneyFlow.ts; its moneyFlow.test.ts holds the two together.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];

const rupees = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN')}`;
/** "2026-11" or "2026-11-30" to "November". */
const monthName = (date: string) => MONTHS[Number(date.slice(5, 7)) - 1];
/** "2026-11-30" to "30 Nov". Read from the text: a Date would shift the day in some time zones. */
const dayMonth = (date: string) => `${Number(date.slice(8, 10))} ${monthName(date).slice(0, 3)}`;

export interface HeadlinePart {
  text: string;
  /** Set when `text` is a rupee amount, so a screen can count up to it. */
  amount?: number;
}

const money = (n: number): HeadlinePart => ({ text: rupees(n), amount: Math.abs(n) });

/** How far the month ran over its income, less the uncounted money that may still cover some of it. */
function overBy(flow: Pick<MoneyFlow, 'result' | 'shown'>): number {
  const { kept, uncounted } = flow.shown;
  return -kept - (flow.result === 'OVERSPENT_AT_LEAST' ? uncounted : 0);
}

/** The month in one sentence, with its amounts apart from the words. */
export function headlineParts(flow: MoneyFlow): HeadlinePart[] {
  const { shown } = flow;
  const ongoing = flow.reach.code === 'ONGOING';
  const opening = ongoing ? `So far in ${monthName(flow.month)}, `
    : flow.reach.code === 'STATEMENTS_MISSING' ? "On the statements you've added, " : '';
  const you = ongoing ? `${opening}you've ` : opening ? `${opening}you ` : 'You ';
  const plain = (sentence: string): HeadlinePart[] =>
    [{ text: opening ? opening + sentence[0].toLowerCase() + sentence.slice(1) : sentence }];

  switch (flow.result) {
    case 'NOTHING':
      return plain('No money came in or went out.');
    case 'INVESTED_ONLY':
      return [{ text: `${you}invested ` }, money(shown.invested), { text: '. No income or spending in these statements.' }];
    case 'NO_INCOME':
      return [{ text: `${you}spent ` }, money(shown.expense), { text: '. No income in these statements.' }];
    case 'KEPT':
      return [{ text: `${you}kept ` }, money(shown.kept), { text: ' of the ' }, money(shown.income), { text: ' that came in.' }];
    case 'EVEN':
      return [{ text: `${you}spent everything that came in.` }];
    case 'OVERSPENT':
      return [{ text: `${you}spent ` }, money(overBy(flow)), { text: ' more than came in.' }];
    case 'KEPT_AT_LEAST':
      return [{ text: `${you}kept at least ` }, money(shown.kept), { text: ' of the ' }, money(shown.income), { text: ' counted as income.' }];
    case 'OVERSPENT_AT_LEAST':
      return [{ text: `${you}spent at least ` }, money(overBy(flow)), { text: ' more than came in.' }];
    case 'UNSETTLED':
      if (shown.expense === 0) {
        return plain(shown.income === 0 ? "Money came in, but it isn't counted yet." : "Money came in, but some of it isn't counted yet.");
      }
      return [{ text: `${you}spent ` }, money(shown.expense), { text: ". What you kept isn't settled yet." }];
    default: // a result a newer server added
      return [];
  }
}

export const headline = (flow: MoneyFlow): string => headlineParts(flow).map((p) => p.text).join('');

export interface FlowPart {
  key: string;
  /** The category, or null where there is no single category to open. */
  id: string | null;
  name: string;
  shown: number;
  givenBackShown: number;
  kind: 'category' | 'rest' | 'invested' | 'leftOver' | 'kept' | 'over';
}

const isKept = (flow: MoneyFlow) => flow.result === 'KEPT' || flow.result === 'KEPT_AT_LEAST';

/**
 * The bar's parts, largest category first: up to `named` categories, the rest of them together, then what was
 * kept. The spending parts add up to the expenses, and with the kept ones to the income. `over` is not one more
 * part of the bar: it is how much of its end lies past the income.
 */
export function parts(flow: MoneyFlow, named: number): FlowPart[] {
  const { shown } = flow;
  const categories = flow.categories.filter((c) => c.shown > 0);
  const out: FlowPart[] = categories.slice(0, named).map((c) => ({
    key: c.id ?? 'none', id: c.id, name: c.name, shown: c.shown, givenBackShown: c.givenBackShown, kind: 'category',
  }));
  const add = (kind: FlowPart['kind'], name: string, amount: number, givenBackShown = 0) => {
    if (amount > 0) out.push({ key: kind, id: null, name, shown: amount, givenBackShown, kind });
  };
  const rest = categories.slice(named);
  add('rest', 'The rest', rest.reduce((n, c) => n + c.shown, 0), rest.reduce((n, c) => n + c.givenBackShown, 0));
  if (isKept(flow)) {
    if (investedInBar(flow)) {
      add('invested', 'Invested', shown.invested);
      add('leftOver', 'Left over', shown.leftOver);
    } else {
      add('kept', 'Kept', shown.kept);
    }
  }
  if (flow.result === 'OVERSPENT' || flow.result === 'OVERSPENT_AT_LEAST') add('over', 'Over', overBy(flow));
  return out;
}

const investedInBar = (flow: MoneyFlow) => isKept(flow) && flow.shown.invested > 0 && flow.shown.invested < flow.shown.kept;

/** What the bar adds up to, or null for no bar. */
export function barTotal(flow: MoneyFlow): number | null {
  return (isKept(flow) ? flow.shown.income : flow.shown.expense) || null;
}

/** "3 tracked accounts · Statements through 30 Nov". Never says a month is complete: an account nobody added is not known. */
export function reachLine(reach: MonthReach): string {
  if (reach.trackedAccounts === 0) return '';
  const out = [`${reach.trackedAccounts} tracked ${reach.trackedAccounts === 1 ? 'account' : 'accounts'}`];
  if (reach.through) {
    const [first, ...others] = reach.behind.filter((b) => b.through !== reach.through);
    out.push(first
      ? `Through ${dayMonth(reach.through)}, ${first.name} through ${dayMonth(first.through)}${others.length > 0 ? ` and ${others.length} more` : ''}`
      : `Statements through ${dayMonth(reach.through)}`);
  }
  if (reach.unchecked.length > 0) out.push(`${reach.unchecked.length} can't be checked`);
  return out.join(' · ');
}

export interface Note {
  kind: 'uncounted' | 'missing' | 'unknown' | 'invested';
  text: string;
  action?: string;
}

/** Keyed by the server's reason. One it adds later gets no line rather than a wrong one. */
const UNCOUNTED_REASON: Record<string, string> = {
  PERSON_INFLOW: 'Mostly money received from people.',
  CARD_UNEXPLAINED_CREDIT: 'Mostly credits on your cards.',
  CASH_DEPOSIT: 'Mostly cash paid in.',
  MERCHANT_CREDIT: 'Mostly money back from shops and apps.',
  UNKNOWN_SENDER: 'Mostly from senders Fynora could not name.',
};

/** What the sentence leaves out: money waiting, statements missing, accounts nobody can check, investments. */
export function notes(flow: MoneyFlow): Note[] {
  const { shown, reach, result } = flow;
  const out: Note[] = [];
  if (shown.uncounted > 0) {
    const reason = UNCOUNTED_REASON[flow.uncountedReason ?? ''];
    out.push({
      kind: 'uncounted', action: 'Tell us what it is',
      text: `${rupees(shown.uncounted)} ${shown.income > 0 ? 'more ' : ''}came in and isn't counted yet.${reason ? ` ${reason}` : ''}`,
    });
  }
  const [first, ...others] = reach.behind;
  if (first || reach.code === 'STATEMENTS_MISSING') {
    const stops = first
      ? `${first.name}'s statements stop on ${dayMonth(first.through)}${
        others.length > 0 ? `, and ${others.length} more ${others.length === 1 ? 'stops' : 'stop'} early` : ''}.`
      : `Some of ${monthName(flow.month)}'s statements are missing.`;
    out.push({ kind: 'missing', text: `${stops} These figures may change.`, action: first && others.length === 0 ? 'Import it' : 'Import them' });
  }
  if (reach.code === 'UNKNOWN' && reach.unchecked.length > 0) {
    const [name, ...more] = reach.unchecked;
    out.push({
      kind: 'unknown',
      text: `${name}${more.length > 0 ? ` and ${more.length} more have` : ' has'} no statement dates, so we can't tell whether every payment is here.`,
    });
  }
  if (shown.invested > 0 && result !== 'INVESTED_ONLY' && !investedInBar(flow)) {
    // Only for KEPT: with money still to count, what was kept can turn out larger than the investment.
    const aside = result === 'KEPT' && shown.invested > shown.kept ? ', more than you kept, so part of it came from other money' : '';
    out.push({ kind: 'invested', text: `${rupees(shown.invested)} went into investments${aside}. It isn't counted as spending.` });
  }
  return out;
}

/** A month in a few words, for a list of months. Empty from an older server. */
export function trendLabel(point: ReportTrendPoint): string {
  const { result, shown } = point;
  if (!result || !shown) return '';
  switch (result) {
    case 'KEPT': return `${rupees(shown.kept)} kept`;
    case 'KEPT_AT_LEAST': return `${rupees(shown.kept)}+ kept`;
    case 'EVEN': return 'all spent';
    case 'OVERSPENT': return `${rupees(overBy({ result, shown }))} over`;
    case 'OVERSPENT_AT_LEAST': return `${rupees(overBy({ result, shown }))}+ over`;
    case 'UNSETTLED': return 'not settled';
    case 'NO_INCOME': return 'no income';
    case 'INVESTED_ONLY': return `${rupees(shown.invested)} invested`;
    case 'NOTHING': return 'nothing moved';
    default: return '';
  }
}

/** A month's bar in a list of months, in whole rupees: spending inside the income, spending past it, and what was kept. */
export function trendBar(point: ReportTrendPoint): { spent: number; over: number; kept: number } {
  const { result, shown } = point;
  if (!result || !shown) return { spent: Math.round(point.expense), over: 0, kept: 0 };
  const over = result === 'OVERSPENT' || result === 'OVERSPENT_AT_LEAST' ? overBy({ result, shown }) : 0;
  const kept = result === 'KEPT' || result === 'KEPT_AT_LEAST' ? shown.kept : 0;
  return { spent: shown.expense - over, over, kept };
}
