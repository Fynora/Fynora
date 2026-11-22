/** Labels for the Merchant Intelligence catalog. */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "today", "yesterday", "5 days ago" within a month, else "3 Oct 2026"; a dash for never. The
 *  date is a calendar day (YYYY-MM-DD), compared with the admin's own calendar day. */
export function lastSeenLabel(iso: string | null, today: Date): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  const seen = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((now - seen) / MS_PER_DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Share of purchases still to sort as shown: rounded DOWN to a whole percent, so 19.6% reads 19%
 *  and never 20% beside a row the 20% line does not flag; "<1%" for a share above zero but under one,
 *  so a little left to sort never reads 0%; a dash with no purchases. */
export function toSortLabel(toSort: number, purchases: number): string {
  if (purchases <= 0) return '—';
  // toSort * 100 / purchases, not (toSort / purchases) * 100: the latter makes 29 of 100 28.999...
  const pct = (toSort * 100) / purchases;
  if (pct > 0 && pct < 1) return '<1%';
  return `${Math.floor(pct)}%`;
}

/** Whether the share is at or above the line, compared as the server compares it
 *  (to_sort * 100 >= line * purchases), with no division to round. */
export function needsARule(toSort: number, purchases: number, linePct: number): boolean {
  return purchases > 0 && toSort * 100 >= linePct * purchases;
}
