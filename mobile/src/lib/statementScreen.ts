import type { AccountCoverage } from '../api/endpoints';
import type { AccountStatementGroup, StatementSummary } from '../types';
import { spokenStatementTitle } from './statementName';
import { money, newestFirst, rowLabel, rowName, transactionCount } from './statementRows';
import { checksGaps, datesOf, spanText, type GapBar, type Row } from './statementTimeline';

/**
 * What the phone's Statement History screen shows, without any screen code. The rules it shares with
 * the web are in statementRows and statementTimeline, which are the same files in both apps.
 */
export type StatementDates = ReadonlyMap<string, { start: string; end: string; approximate: boolean }>;
export type StatementEntry = { kind: 'statement'; statement: StatementSummary; group: AccountStatementGroup };
export type GapEntry = { kind: 'gap'; gap: GapBar; group: AccountStatementGroup };
export type Entry = StatementEntry | GapEntry;

const FIRST = 4;
const yearOf = (date: string) => Number(date.slice(0, 4));
const touches = (span: { start: string; end: string }, year: number) => yearOf(span.start) <= year && yearOf(span.end) >= year;
const inWords = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export function statementDates(groups: AccountStatementGroup[], coverage: ReadonlyMap<string, AccountCoverage | undefined>): StatementDates {
  return new Map(groups.flatMap((g) => g.statements.flatMap((s) => {
    const own = datesOf(s, coverage.get(g.accountId));
    return own ? [[s.id, own] as const] : [];
  })));
}

/** The years a statement is listed under. One with no dates is under the year it was imported, as countInYear has it. */
function yearsOf(s: StatementSummary, dates: StatementDates): { start: number; end: number } {
  const own = dates.get(s.id);
  if (own) return { start: yearOf(own.start), end: yearOf(own.end) };
  const imported = new Date(s.importedAt).getFullYear();
  return { start: imported, end: imported };
}

/**
 * Oldest first. Unlike the web's yearsWithStatements this has the years of statements with no dates and
 * of replaced ones: here the year limits the rows, so a year left out could never be reached.
 */
export function yearsToShow(groups: AccountStatementGroup[], dates: StatementDates): number[] {
  const years = new Set<number>();
  for (const s of groups.flatMap((g) => g.statements)) {
    const { start, end } = yearsOf(s, dates);
    for (let y = start; y <= end; y++) years.add(y);
  }
  return [...years].sort((a, b) => a - b);
}

/** One account from its oldest statement to its newest, with the gaps between them. */
export function entries(row: Row, dates: StatementDates): Entry[] {
  const { group, gaps } = row;
  const list: Entry[] = newestFirst(group.statements, (s) => dates.get(s.id) ?? null).reverse()
    .map((statement) => ({ kind: 'statement', statement, group }));
  for (const gap of gaps) {
    const after = list.findIndex((x) => x.kind === 'statement' && (dates.get(x.statement.id)?.start ?? '') > gap.end);
    list.splice(after === -1 ? list.length : after, 0, { kind: 'gap', gap, group });
  }
  return list;
}

export function inYear(entry: Entry, dates: StatementDates, year: number): boolean {
  if (entry.kind === 'gap') return touches(entry.gap, year);
  const { start, end } = yearsOf(entry.statement, dates);
  return start <= year && end >= year;
}

/** Newest first, from a list that is oldest first. */
export function entriesInYear(list: Entry[], dates: StatementDates, year: number): Entry[] {
  return list.filter((e) => inYear(e, dates, year)).reverse();
}

/** The first four statements and every gap: a gap is never behind "Show more". */
export function firstEntries(list: Entry[], all: boolean): { shown: Entry[]; hidden: number } {
  if (all) return { shown: list, hidden: 0 };
  let statements = 0;
  const shown = list.filter((e) => e.kind === 'gap' || ++statements <= FIRST);
  return { shown, hidden: Math.max(0, statements - FIRST) };
}

const isWholeMonths = (start: string, end: string) => {
  const [y, m, d] = end.split('-').map(Number);
  return start.endsWith('-01') && d === new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** The dates a row adds to its name, or null when the name already says them. */
export function datesLine(s: StatementSummary, dates: StatementDates): string | null {
  const own = dates.get(s.id);
  if (!own) return 'No dates printed';
  if (own.approximate) return `About ${spanText(own.start, own.end)}`;
  const hasName = Boolean(s.displayTitle?.trim() && s.displaySubtitle?.trim());
  if (hasName && (/^\d/.test(rowName(s)) || isWholeMonths(own.start, own.end))) return null;
  return spanText(own.start, own.end, !hasName);
}

/** What the year is missing, with its gaps. Null while accounts are being checked, and when none is ever checked. */
export function bandLine(rows: Row[], year: number, checking: boolean): { text: string; gaps: GapBar[] } | null {
  if (checking) return null;
  const checked = rows.filter((r) => checksGaps(r.group)).length;
  if (checked === 0) return null;
  const unknown = rows.filter((r) => !r.gapsKnown).map((r) => r.group.accountName);
  const couldNot = unknown.length ? `We couldn't check ${inWords(unknown)} for gaps.` : '';
  const found = rows.flatMap((r) => r.gaps.filter((g) => touches(g, year)).map((gap) => ({ gap, name: r.group.accountName })));
  const gaps = found.map((f) => f.gap);
  if (found.length > 0) {
    const [{ gap, name }] = found;
    const what = found.length === 1 ? `${name} has no statement for ${spanText(gap.start, gap.end, false)}.` : `${found.length} stretches have no statement.`;
    return { text: `${what} ${couldNot}`.trim(), gaps };
  }
  if (couldNot) return { text: couldNot, gaps };
  const none = rows.some((r) => r.unsure.some((days) => touches(days, year))) ? 'No clear gaps' : 'No days missed';
  return { text: checked === rows.length ? `${none} between your statements.` : `${none}, leaving out deleted and Bank Sync accounts.`, gaps };
}

/** The year strip in one sentence. The strip is a picture, so this is all a screen reader has of it. */
export function stripSpoken(row: Row, year: number): string {
  const n = row.bars.filter((b) => touches(b, year)).reduce((sum, b) => sum + b.ids.length, 0);
  const gaps = row.gaps.filter((g) => touches(g, year)).map((g) => {
    // The sentence starts with the year, so a gap over New Year is told by its part of this one.
    const start = yearOf(g.start) < year ? `${year}-01-01` : g.start;
    const end = yearOf(g.end) > year ? `${year}-12-31` : g.end;
    return spanText(start, end, false);
  });
  const count = n === 0 ? 'no statements' : `${n} statement${n === 1 ? '' : 's'}`;
  return `${year}: ${count}${gaps.length ? `, none for ${inWords(gaps)}` : ''}`;
}

/** What the statement printed as its result: a card's total due, otherwise the closing balance. */
export function rowAmount(s: StatementSummary): { label: 'Total due' | 'Closing balance'; amount: number } | null {
  if (s.totalAmountDue != null) return { label: 'Total due', amount: s.totalAmountDue };
  if (s.closingBalance != null) return { label: 'Closing balance', amount: s.closingBalance };
  return null;
}

/** A whole row as a screen reader says it. */
export function rowSpoken(s: StatementSummary, dates: StatementDates): string {
  const end = rowAmount(s);
  return [
    spokenStatementTitle(rowName(s)), datesLine(s, dates), transactionCount(s.transactionsImported), rowLabel(s),
    end && `${end.label.toLowerCase()} ${money(end.amount)}`,
  ].filter(Boolean).join(', ');
}

/** Every live copy of the same file, first import first. Empty when it was imported once. */
export function sameFile(s: StatementSummary, all: StatementSummary[]): StatementSummary[] {
  const first = s.sameFileAs ?? s.id;
  const later = all.filter((x) => x.sameFileAs === first).sort((a, b) => a.importedAt.localeCompare(b.importedAt));
  const original = all.find((x) => x.id === first);
  return original && later.length > 0 ? [original, ...later] : [];
}
