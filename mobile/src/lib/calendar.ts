/**
 * Dates and months in words. The web and phone apps each hold this file, and
 * scripts/check-shared-client-files.py fails when the two differ. No screen code.
 *
 * Two genuinely different kinds of date come from the API.
 *
 * A date-only value (Java `LocalDate` -- a maturity date, a statement period boundary, a due date)
 * is a calendar date with no timezone. `new Date('2027-03-12')` parses it as UTC midnight, so
 * `toLocaleDateString` in any timezone BEHIND UTC renders the previous day: a deposit maturing on
 * 12 March shows as 11 March for a user in the Americas. Every existing call site had this bug --
 * it just never surfaced, because Finora's users are in IST (UTC+5:30), where UTC midnight is still
 * the same calendar day.
 *
 * A timestamp (Java `Instant` -- when an import ran) is a real moment and SHOULD be converted into
 * the viewer's timezone, so it must not get the same treatment.
 *
 * `formatDate` distinguishes them by shape rather than making every caller remember which it has,
 * because the two are indistinguishable at the type level (both arrive as `string`) and getting it
 * wrong is silent.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "Sep", never "Sept". Intl's en-IN and en-GB write September as "Sept" (browsers and Node alike),
 * where the server's emails and every other month in the app use three letters. Every en-IN or
 * en-GB date that names its month goes through this.
 */
export function withSep(text: string): string {
  return text.replace(/\bSept\b/g, 'Sep');
}

const DEFAULT_OPTIONS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
};

/**
 * Renders an API date for display. Date-only values are parsed in the LOCAL calendar so the day
 * shown is the day the statement says; timestamps keep their instant semantics.
 *
 * Returns an empty string for null/undefined so callers can interpolate without guarding, which is
 * what every call site was already doing by hand.
 */
export function formatDate(value: string | null | undefined,
                           options: Intl.DateTimeFormatOptions = DEFAULT_OPTIONS): string {
  if (!value) return '';

  const match = DATE_ONLY.exec(value);
  if (match) {
    // Explicit y/m/d construction is local-time by definition -- no UTC round trip to shift it.
    const [year, month, day] = value.split('-').map(Number);
    return withSep(new Date(year, month - 1, day).toLocaleDateString('en-IN', options));
  }

  const parsed = new Date(value);
  // An unparseable string would otherwise render as the literal "Invalid Date".
  return Number.isNaN(parsed.getTime()) ? '' : withSep(parsed.toLocaleDateString('en-IN', options));
}

/** "4 Oct": a day and a short month, Sep never Sept. */
export function dayMonth(date: string): string {
  return formatDate(date, { day: 'numeric', month: 'short' });
}

/** Whole days from one YYYY-MM-DD to another, counted on the calendar. */
export function daysBetween(from: string, to: string): number {
  const at = (d: string) => {
    const [y, m, day] = d.split('-').map(Number);
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((at(to) - at(from)) / 86_400_000);
}

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number) => String(n).padStart(2, '0');

/** "September", or "September 2026" */
export function longMonth(month: string, withYear = false): string {
  const [y, m] = month.split('-').map(Number);
  return withYear ? `${NAMES[m - 1]} ${y}` : NAMES[m - 1];
}

/** YYYY-MM-DD of a YYYY-MM month's last day. */
export function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

/** The months from first to last, as YYYY-MM. Both ends included, newest first; none when the last month is before the first. */
export function monthsBetween(first: string, last: string): string[] {
  const months: string[] = [];
  let [y, m] = last.split('-').map(Number);
  while (`${y}-${two(m)}` >= first) {
    months.push(`${y}-${two(m)}`);
    m -= 1;
    if (m === 0) { y -= 1; m = 12; }
  }
  return months;
}
