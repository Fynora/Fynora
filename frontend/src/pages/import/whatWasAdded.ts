import type { ImportSummary } from '../../types';
import { sectionToSend, shownRows, type CheckState } from './importState';

/** Why payments were left out, from the answers given. */
export interface LeftOut { alreadyThere: number; byYou: number; otherMonths: number }

export function leftOut(state: CheckState): LeftOut {
  const out: LeftOut = { alreadyThere: 0, byYou: 0, otherMonths: 0 };
  state.sections.forEach((s, i) => {
    const { included } = sectionToSend(state, i).review;
    const shown = shownRows(state, i);
    out.otherMonths += s.rows.length - shown.length;
    for (const at of shown) {
      if (included[at]) continue;
      if (s.rows[at].duplicateMatch != null && s.review.decisions[at] === 'skip') out.alreadyThere++;
      else out.byYou++;
    }
  });
  return out;
}

/** The number is the server's. The reasons are given only when they account for all of it. */
export function leftOutText({ alreadyThere, byYou, otherMonths }: LeftOut, skipped: number): string {
  if (skipped === 0) return '';
  const n = (count: number) => count.toLocaleString('en-IN');
  if (alreadyThere + byYou + otherMonths !== skipped) return `${n(skipped)} left out.`;
  return [
    alreadyThere > 0 && `${n(alreadyThere)} left out because ${alreadyThere === 1 ? 'it was' : 'they were'} already there.`,
    byYou > 0 && `${n(byYou)} left out by you.`,
    otherMonths > 0 && `${n(otherMonths)} from other months left out.`,
  ].filter(Boolean).join(' ');
}

const added = (summaries: ImportSummary[], total: (s: ImportSummary) => number) =>
  summaries.reduce((sum, s) => sum + Math.round(total(s) * 100), 0) / 100;

export const totals = (summaries: ImportSummary[]) => ({
  count: summaries.reduce((n, s) => n + s.imported, 0),
  skipped: summaries.reduce((n, s) => n + s.skipped, 0),
  out: added(summaries, (s) => s.totalDebits),
  in: added(summaries, (s) => s.totalCredits),
});

/** The days all of the statements cover together, or null when one of them does not say. */
export function daysAdded(summaries: ImportSummary[]): { from: string; to: string } | null {
  if (summaries.some((s) => !s.statementPeriodStart || !s.statementPeriodEnd)) return null;
  const from = summaries.map((s) => s.statementPeriodStart!).sort()[0];
  const to = summaries.map((s) => s.statementPeriodEnd!).sort().reverse()[0];
  return from ? { from, to } : null;
}
