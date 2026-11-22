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

/** Share of purchases still to sort, whole percent; null with no purchases. */
export function toSortPercent(toSort: number, purchases: number): number | null {
  return purchases > 0 ? Math.round((toSort / purchases) * 100) : null;
}

/** Whether the share is at or above the line (compared unrounded, as the server does). */
export function needsARule(toSort: number, purchases: number, linePct: number): boolean {
  return purchases > 0 && (toSort / purchases) * 100 >= linePct;
}
