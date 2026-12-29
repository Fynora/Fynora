import type { AccountStatementGroup, StatementSummary, Transaction } from '../types';
import { statementSubtitle, statementTitle } from './statementName';

/** What the Statement History page calls a statement, how it finds and orders them, and what it says a delete will do. */
export type RowLabel = 'Replaced, not counted' | 'Imported again' | 'Latest month only' | `${number} possible duplicate${'' | 's'}`;
type Dates = { start: string; end: string };

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export const transactionCount = (n: number) => `${n.toLocaleString('en-IN')} transaction${n === 1 ? '' : 's'}`;
const count = transactionCount;

/** To the paisa, as the statement printed it. A balance below zero keeps its sign. */
export const money = (n: number) => `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The statement inside its own account: "Aug 2026 statement". The server adds "· Replaced", which the label already says. */
export function rowName(s: StatementSummary): string {
  return statementSubtitle(s)?.replace(/ · Replaced$/, '') ?? statementTitle(s);
}

export const fullName = (s: StatementSummary, g: AccountStatementGroup) => `${g.accountName}, ${rowName(s)}`;

export function rowLabel(s: StatementSummary): RowLabel | null {
  if (s.supersededBy) return 'Replaced, not counted';
  if (s.sameFileAs) return 'Imported again';
  if (s.latestMonthOnly) return 'Latest month only';
  if (s.duplicateCount > 0) return `${s.duplicateCount} possible duplicate${s.duplicateCount === 1 ? '' : 's'}`;
  return null;
}

function ownDates(s: StatementSummary): Dates | null {
  return s.statementPeriodStart && s.statementPeriodEnd ? { start: s.statementPeriodStart, end: s.statementPeriodEnd } : null;
}

/** "august 2026" for every month from the first day to the last. */
function monthsIn({ start, end }: Dates): string[] {
  const index = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const months: string[] = [];
  for (let i = index(start); i <= index(end); i++) months.push(`${MONTHS[i % 12]} ${Math.floor(i / 12)}`);
  return months;
}

/**
 * Every word has to be found, in any order. A month followed by a year is one word, so "jan 2025"
 * does not find 16 Dec 2025 to 15 Jan 2026.
 */
export function matches(s: StatementSummary, g: AccountStatementGroup, search: string, dates: Dates | null = ownDates(s)): boolean {
  const text = [statementTitle(s), s.displaySubtitle, s.fileName, g.accountName, g.bank.officialName, g.bank.shortName]
    .filter(Boolean).join(' ').toLowerCase();
  const months = dates ? monthsIn(dates) : [];
  const words = search.toLowerCase().match(/[a-z]{3,9}\s+\d{4}(?!\S)|\S+/g) ?? [];
  return words.every((word) => {
    const [, month, year] = /^([a-z]+)\s+(\d{4})$/.exec(word) ?? [];
    if (month && !MONTHS.some((m) => m.startsWith(month))) return [month, year].every((w) => text.includes(w) || months.some((m) => m.includes(w)));
    if (month) return text.includes(`${month} ${year}`) || months.some((m) => m.startsWith(month) && m.endsWith(year));
    return text.includes(word) || months.some((m) => m.includes(word));
  });
}

/** By last day, then by import. A replaced statement follows the one that replaced it. */
export function newestFirst(statements: StatementSummary[], dates: (s: StatementSummary) => Dates | null = ownDates): StatementSummary[] {
  const last = (s: StatementSummary) => (ownDates(s) ?? dates(s))?.end ?? s.importedAt.slice(0, 10);
  const sorted = [...statements].sort((a, b) => last(b).localeCompare(last(a)) || b.importedAt.localeCompare(a.importedAt));
  const ids = new Set(statements.map((s) => s.id));
  const ordered = new Set<StatementSummary>();
  const add = (s: StatementSummary) => {
    if (ordered.has(s)) return;
    ordered.add(s);
    sorted.filter((older) => older.supersededBy === s.id).forEach(add);
  };
  sorted.filter((s) => !s.supersededBy || !ids.has(s.supersededBy)).forEach(add);
  sorted.forEach(add);
  return [...ordered];
}

export function orderedGroups(groups: AccountStatementGroup[]): AccountStatementGroup[] {
  return [...groups.filter((g) => !g.deleted), ...groups.filter((g) => g.deleted)];
}

/** Added in paise, so 0.10 and 0.20 make 0.30. A transaction marked as a duplicate is not counted anywhere else either. */
export function moneyInOut(transactions: Transaction[]): { out: number; in: number } {
  const total = (type: Transaction['type']) => transactions
    .filter((t) => t.type === type && t.reconciliationStatus !== 'DUPLICATE')
    .reduce((sum, t) => sum + Math.round(t.amount * 100), 0) / 100;
  return { out: total('EXPENSE'), in: total('INCOME') };
}

/** Why "Import this file again" is off, or null when it is not. */
export function importAgainBlocked(s: StatementSummary, g: AccountStatementGroup): string | null {
  if (g.deleted) return "You can't import this again because its account was deleted.";
  if (g.primarySource === 'ACCOUNT_AGGREGATOR') return "You can't import into an account that uses Bank Sync.";
  if (s.supersededBy) return 'A newer statement replaced this one. Import that one again instead.';
  return null;
}

/**
 * The month a statement was cut to, as "November". Null when it was not cut, or when the whole file
 * was imported later, so there is nothing left to add. `copies` is every live import of the same file.
 */
export function onlyMonthAdded(s: StatementSummary, copies: StatementSummary[]): string | null {
  if (!s.latestMonthOnly || !s.statementPeriodStart || copies.some((x) => !x.latestMonthOnly)) return null;
  const month = MONTHS[Number(s.statementPeriodStart.slice(5, 7)) - 1];
  return month ? month[0].toUpperCase() + month.slice(1) : null;
}

/** The earlier copies that count again once `s` is deleted. None when `s` was itself replaced: they stay out. */
export function returningWith(s: StatementSummary, all: StatementSummary[]): StatementSummary[] {
  return s.supersededBy ? [] : all.filter((x) => x.supersededBy === s.id);
}

/**
 * What deleting `s` will do (StatementImportService.delete). `held` is how many transactions it holds
 * now and `returning` how many its earlier copies hold; null or left out when not known.
 *
 * "May change" is deliberate: the balance does not move when a later closing balance already took over.
 */
export function deleteLines(s: StatementSummary, all: StatementSummary[], held: number | null, returning: number | null = null): { main: string; comesBack: string | null } {
  if (s.supersededBy) {
    const what = held === null ? ' and its transactions' : held > 0 ? ` and its ${count(held)}` : '';
    const they = held === null || held > 1 ? "They aren't" : "It isn't";
    return { main: `This deletes the replaced copy${what}. ${they} counted now, so your balance stays the same.`, comesBack: null };
  }
  const main = held === 0
    ? 'This deletes the statement. It has no transactions now. Your account balance may change.'
    : `This deletes the statement and the ${held === null ? 'transactions' : count(held)} it added. Your account balance may change. Your other transactions stay.`;

  const earlier = returningWith(s, all).length;
  if (earlier === 0) return { main, comesBack: null };
  const back = earlier === 1 ? 'The earlier copy comes back.' : `The ${earlier} earlier copies come back.`;
  if (returning === 0) return { main, comesBack: back };
  return { main, comesBack: `${back} ${earlier === 1 ? 'Its' : 'Their'} ${returning === null ? 'transactions' : count(returning)} will count again.` };
}
