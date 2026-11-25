import type { RuleTextDto } from '../types';

/** Whether an enabled global category rule's text already covers this merchant name, compared
 *  ignoring case the way the rule's operator reads: CONTAINS anywhere, EQUALS the whole name,
 *  STARTS_WITH at its start. A text check only: a rule on DESCRIPTION reads the bank's narration,
 *  which usually carries the merchant name but need not. */
export function ruleMentionsName(texts: RuleTextDto[], name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n) return false;
  return texts.some((t) => {
    const v = t.value.trim().toLowerCase();
    if (!v) return false;
    if (t.operator === 'CONTAINS') return n.includes(v);
    if (t.operator === 'EQUALS') return n === v;
    if (t.operator === 'STARTS_WITH') return n.startsWith(v);
    return false;
  });
}

/** Whole-percent share, rounded down so it never reads higher than it is; null with nothing to divide. */
export function shareLabel(part: number, whole: number): string | null {
  if (whole <= 0) return null;
  const pct = Math.floor((part * 100) / whole);
  return part > 0 && pct < 1 ? '<1%' : `${pct}%`;
}

/** The admin's own calendar day (YYYY-MM-DD) of an instant, for lastSeenLabel; slicing the ISO
 *  text would give the UTC day, a day early in India until 05:30. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A calendar day (YYYY-MM-DD) as "26 Nov 2026", read as a date, not an instant, so no time zone moves it. */
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
