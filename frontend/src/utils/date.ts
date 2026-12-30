export { formatDate, withSep } from '../lib/calendar';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const MONTH_ABBREVIATIONS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * The fixed `DD-MMM-YYYY` display format the transaction import review table standardizes on
 * (e.g. `01-Jul-2026`), regardless of how the source statement printed its dates or what locale
 * the browser is in.
 *
 * Deliberately NOT built on `toLocaleDateString`, unlike {@link formatDate} above: locale
 * formatting is exactly right when the goal is "render this the way the viewer's own locale
 * expects," which is `formatDate`'s job elsewhere in the app, but wrong here, where the whole
 * point is one fixed, unambiguous shape regardless of locale or browser. Reuses `formatDate`'s
 * same local-calendar y/m/d construction for a date-only value, so it inherits the identical fix
 * for the UTC-midnight-shifts-a-day-behind bug documented above, without inheriting locale
 * variance.
 */
/**
 * The time-of-day half of {@link formatDate} -- a real moment (an `Instant`, e.g. when an import
 * stage ran), rendered in the viewer's own timezone, in the same `'en-IN'` locale every other
 * formatter here uses. Bug fix: the import timeline (Premium Import Reliability v1, §3.1) first
 * shipped calling `toLocaleTimeString()` with no locale argument, the one date/time display in the
 * app that let the browser's default locale decide the format instead of matching every sibling
 * call site's explicit `'en-IN'`.
 */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleTimeString('en-IN');
}

/**
 * A Date to the "YYYY-MM-DD" a backend LocalDate field expects, read in the browser's own
 * timezone.
 *
 * Not `toISOString().slice(0, 10)`, which converts to UTC first: for anyone east of UTC, a date
 * picked as the 1st is submitted as the previous month's last day. Mirrors mobile's
 * `toLocalDateString` in mobile/src/lib/format.ts, added for the same reason.
 */
export function toLocalDateString(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * The latest date a transaction can be given: tomorrow. The backend refuses anything later
 * (TXN_013, ReportableDates), because one row typed with the wrong year took over every money
 * screen; this is the same limit on the picker, so the date input does not offer it in the first
 * place. The server's own check, in the user's saved timezone, is the one that decides.
 */
export function latestTransactionDate(now: Date = new Date()): string {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return toLocalDateString(tomorrow);
}

export function formatDateDDMMMYYYY(value: string | null | undefined): string {
  if (!value) return '';

  let year: number, month: number, day: number;
  const match = DATE_ONLY.exec(value);
  if (match) {
    [year, month, day] = value.split('-').map(Number);
  } else {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return '';
    year = parsed.getFullYear();
    month = parsed.getMonth() + 1;
    day = parsed.getDate();
  }

  return `${String(day).padStart(2, '0')}-${MONTH_ABBREVIATIONS[month - 1]}-${year}`;
}
