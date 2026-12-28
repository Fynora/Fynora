import type { AccountCoverage } from '../api/endpoints';
import type { AccountStatementGroup, StatementSummary } from '../types';

/**
 * The Statement History timeline without any screen code: which days each account's statements
 * cover, and the stretches between them that none does. Dates stay YYYY-MM-DD text and are
 * compared as text, so no time zone can move a day.
 */
export interface Bar {
  /** Newest import first. More than one when statements have the same first and last day. */
  ids: string[];
  start: string;
  end: string;
  /** The file printed no dates; these are its first and last transaction. */
  approximate: boolean;
  /** 0 is the top. Statements that share two or more days sit on different levels. */
  level: number;
}
export interface GapBar { accountId: string; start: string; end: string; before: number | null; after: number | null }
export interface Row {
  group: AccountStatementGroup;
  bars: Bar[];
  gaps: GapBar[];
  /** Uncovered days beside a file with no printed dates, too few to call a gap. The words must not call them covered. */
  unsure: { start: string; end: string }[];
  levels: number;
  gapsKnown: boolean;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86_400_000;

const parts = (date: string) => date.split('-').map(Number) as [number, number, number];
const dayNumber = (date: string) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d) / DAY_MS; };
const addDays = (date: string, days: number) => new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
const yearOf = (date: string) => Number(date.slice(0, 4));
const touches = (span: { start: string; end: string }, year: number) => yearOf(span.start) <= year && yearOf(span.end) >= year;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const isLive = (s: StatementSummary) => !s.supersededBy;
/** A deleted account and one on Bank Sync are not waiting for a statement, so their gaps are never asked for. */
export const checksGaps = (g: AccountStatementGroup) => !g.deleted && g.primarySource !== 'ACCOUNT_AGGREGATOR';

/** "1 to 30 September 2026", "16 Jul to 15 Aug 2026". Two years are always both written. */
export function spanText(start: string, end: string, withYear = true): string {
  const [y1, m1, d1] = parts(start);
  const [y2, m2, d2] = parts(end);
  const year = withYear ? ` ${y2}` : '';
  const short = (m: number) => MONTHS[m - 1].slice(0, 3);
  if (y1 !== y2) return `${d1} ${short(m1)} ${y1} to ${d2} ${short(m2)} ${y2}`;
  if (m1 !== m2) return `${d1} ${short(m1)} to ${d2} ${short(m2)}${year}`;
  return `${d1 === d2 ? d1 : `${d1} to ${d2}`} ${MONTHS[m2 - 1]}${year}`;
}

/** The dates to draw a statement by, or null when neither it nor its transactions have any. */
export function datesOf(s: StatementSummary, coverage: AccountCoverage | undefined): { start: string; end: string; approximate: boolean } | null {
  if (s.statementPeriodStart && s.statementPeriodEnd) return { start: s.statementPeriodStart, end: s.statementPeriodEnd, approximate: false };
  const segment = coverage?.segments.find((x) => x.statementImportId === s.id);
  return segment ? { start: segment.periodStart, end: segment.periodEnd, approximate: true } : null;
}

function barsOf(group: AccountStatementGroup, coverage: AccountCoverage | undefined): { bars: Bar[]; levels: number } {
  const byDates = new Map<string, Bar>();
  const newestImport = [...group.statements].filter(isLive).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  for (const s of newestImport) {
    const dates = datesOf(s, coverage);
    if (!dates) continue;
    const key = `${dates.start} ${dates.end}`;
    const bar = byDates.get(key);
    if (bar) {
      bar.ids.push(s.id);
      bar.approximate = bar.approximate && dates.approximate;
    } else byDates.set(key, { ids: [s.id], ...dates, level: 0 });
  }
  const bars = [...byDates.values()].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  // Some banks print the same day as one period's last and the next one's first, so one shared day is no overlap.
  const lastEnds: string[] = [];
  for (const bar of bars) {
    const free = lastEnds.findIndex((end) => end <= bar.start);
    bar.level = free === -1 ? lastEnds.length : free;
    lastEnds[bar.level] = bar.end;
  }
  return { bars, levels: Math.max(1, lastEnds.length) };
}

function holdsWholeMonth(start: string, end: string): boolean {
  const [y, m, d] = parts(start);
  const first = d === 1 ? Date.UTC(y, m - 1, 1) : Date.UTC(y, m, 1);
  const from = new Date(first);
  const last = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0);
  return last / DAY_MS <= dayNumber(end);
}

/**
 * A file with no printed dates ends at its last transaction, so a quiet last week beside it is not
 * a gap. Only a whole calendar month is.
 */
function isRealGap(gap: { gapStart: string; gapEnd: string }, coverage: AccountCoverage): boolean {
  const onlyApproximate = (side: AccountCoverage['segments']) => side.length > 0 && side.every((s) => s.approximate === true);
  const before = coverage.segments.filter((s) => s.periodEnd === addDays(gap.gapStart, -1));
  const after = coverage.segments.filter((s) => s.periodStart === addDays(gap.gapEnd, 1));
  return !(onlyApproximate(before) || onlyApproximate(after)) || holdsWholeMonth(gap.gapStart, gap.gapEnd);
}

/** `coverage` is undefined while it loads and when it could not be loaded. */
export function timelineRow(group: AccountStatementGroup, coverage: AccountCoverage | undefined): Row {
  const checked = checksGaps(group);
  const gaps: GapBar[] = [];
  const unsure: Row['unsure'] = [];
  if (checked && coverage) {
    for (const g of coverage.gaps) {
      const days = { start: g.gapStart, end: g.gapEnd };
      if (isRealGap(g, coverage)) gaps.push({ accountId: group.accountId, ...days, before: g.balanceBefore ?? null, after: g.balanceAfter ?? null });
      else unsure.push(days);
    }
  }
  return { group, ...barsOf(group, coverage), gaps, unsure, gapsKnown: !checked || coverage !== undefined };
}

/** Oldest first. A year only a gap touches is not one. */
export function yearsWithStatements(rows: Row[]): number[] {
  const years = new Set<number>();
  for (const bar of rows.flatMap((r) => r.bars)) for (let y = yearOf(bar.start); y <= yearOf(bar.end); y++) years.add(y);
  return [...years].sort((a, b) => a - b);
}

/** Where a stretch of days sits in a year's row, from 0 to 1. Null when it is not in that year. */
export function place(start: string, end: string, year: number): { left: number; width: number } | null {
  if (!touches({ start, end }, year)) return null;
  const first = dayNumber(`${year}-01-01`);
  const days = dayNumber(`${year + 1}-01-01`) - first;
  const from = Math.max(dayNumber(start), first);
  const to = Math.min(dayNumber(end), first + days - 1);
  return { left: (from - first) / days, width: (to - from + 1) / days };
}

/** The statements that count and touch the year. One with no dates at all counts in the year it was imported. */
export function countInYear(groups: AccountStatementGroup[], rows: Row[], year: number): number {
  const barOf = new Map(rows.flatMap((r) => r.bars.flatMap((b) => b.ids.map((id) => [id, b] as const))));
  return groups.flatMap((g) => g.statements).filter(isLive).filter((s) => {
    const bar = barOf.get(s.id);
    return bar ? touches(bar, year) : new Date(s.importedAt).getFullYear() === year;
  }).length;
}

const inWords = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const NAMED_GAPS = 3;

/** What the year's gaps are, and which accounts could not be checked. Empty when no account is ever checked. */
export function gapLine(rows: Row[], year: number): string {
  const unknown = rows.filter((r) => !r.gapsKnown).map((r) => r.group.accountName);
  const couldNot = unknown.length ? `We couldn't check ${inWords(unknown)} for gaps.` : '';
  const gaps = rows.flatMap((r) => r.gaps.filter((g) => touches(g, year))
    .map((g) => `${r.group.accountName}, ${spanText(g.start, g.end, false)}`));
  if (gaps.length) {
    const more = gaps.length > NAMED_GAPS ? `; and ${gaps.length - NAMED_GAPS} more` : '';
    const count = gaps.length === 1 ? "One stretch isn't" : `${gaps.length} stretches aren't`;
    return `${count} covered: ${gaps.slice(0, NAMED_GAPS).join('; ')}${more}. ${couldNot}`.trim();
  }
  if (couldNot) return couldNot;
  const checked = rows.filter((r) => checksGaps(r.group)).length;
  if (checked === 0) return '';
  const none = rows.some((r) => r.unsure.some((days) => touches(days, year))) ? 'No clear gaps' : 'No gaps';
  return checked === rows.length ? `${none} between them.` : `${none}, leaving out deleted and Bank Sync accounts.`;
}

/** One account with fewer than four statements gets a sentence instead of a chart. */
export function shortHistory(rows: Row[]): { title: string; line: string } | null {
  if (rows.length !== 1) return null;
  const [{ group, bars, gaps, unsure, gapsKnown }] = rows;
  const count = group.statements.filter(isLive).length;
  if (count === 0 || count >= 4) return null;
  const has = `${group.accountName} has ${plural(count, 'statement')}`;
  if (bars.length === 0) return { title: has, line: count === 1 ? 'It has no dates to show.' : 'They have no dates to show.' };
  if (!gapsKnown) return { title: has, line: "We couldn't check for gaps." };
  const dated = bars.reduce((sum, b) => sum + b.ids.length, 0);
  const undated = count - dated;
  const more = undated === 0 ? '' : ` ${undated === 1 ? 'One more has' : `${undated} more have`} no dates to show.`;
  if (gaps.length) return { title: has, line: `Nothing covers ${inWords(gaps.map((g) => spanText(g.start, g.end)))}.${more}` };

  const last = bars.reduce((a, b) => (b.end > a.end ? b : a));
  const about = bars[0].approximate || last.approximate || unsure.length > 0 ? 'about ' : '';
  const dates = `${about}${spanText(bars[0].start, last.end)}`;
  if (!checksGaps(group)) {
    const who = count === 1 ? 'It runs' : dated === 1 ? 'One runs' : 'They run';
    return { title: has, line: `${who} from ${dates}.${more}` };
  }
  const between = unsure.length > 0 ? 'no clear gap' : 'no gap';
  return {
    title: `${group.accountName} is covered from ${dates}`,
    line: (dated === 1 ? '1 statement.' : `${dated} statements, with ${between} between them.`) + more,
  };
}
