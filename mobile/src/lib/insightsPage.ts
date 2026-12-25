import { fmtCurrency } from './format';

/** Whole rupees: thirty paise is ₹0, never -₹0. */
export const rupees = (amount: number) => fmtCurrency(Math.round(amount));

/** What the Insights screen writes around the server's figures: months, dates, signs and bar positions. */

/** "November"; with its year when it is a year or more from the month the screen shows. */
export function monthName(month: string, shown: string = month): string {
  const [y, m] = month.split('-').map(Number);
  const [sy, sm] = shown.split('-').map(Number);
  const far = Math.abs((sy - y) * 12 + sm - m) >= 12;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', ...(far ? { year: 'numeric' } : {}) });
}

/** The month `by` months from this one, as "YYYY-MM". */
export function monthFrom(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** "August to October", or "July, September and October" when one between them is missing. Oldest first. */
export function monthsList(months: string[], shown: string): string {
  const names = months.map((m) => monthName(m, shown));
  if (names.length < 2) return names[0] ?? '';
  const last = names[names.length - 1];
  const unbroken = months.every((m, i) => i === 0 || m === monthFrom(months[i - 1], 1));
  if (unbroken) return `${names[0]} ${names.length === 2 ? 'and' : 'to'} ${last}`;
  return `${names.slice(0, -1).join(', ')} and ${last}`;
}

/** "Based on your statements for 1 to 30 November." The days are all in one month. */
export function coveredLine(from: string, through: string): string {
  const day = (d: string) => Number(d.slice(8, 10));
  const days = from === through ? `${day(from)}` : `${day(from)} to ${day(through)}`;
  return `Based on your statements for ${days} ${monthName(from.slice(0, 7))}.`;
}

/** "+₹4,860" or "−₹900". The sign says the direction to someone who cannot see the colour. */
export function signed(n: number): string {
  const whole = Math.round(n);
  if (whole === 0) return rupees(0);
  return `${whole > 0 ? '+' : '−'}${rupees(Math.abs(whole))}`;
}

export interface Stair { left: number; width: number }

/** The narrowest bar that can still be seen, in percent of the track. */
const THINNEST = 0.8;

/**
 * Where each change sits on one shared track, in percent: every bar starts where the one before it ended,
 * the first at the average and the last at this month. The track runs from the lowest point reached to the
 * highest, so no bar leaves it.
 */
export function stairs(changes: number[]): Stair[] {
  const at = [0];
  for (const c of changes) at.push(at[at.length - 1] + c);
  const low = Math.min(...at);
  const range = Math.max(...at) - low;
  if (range === 0) return changes.map(() => ({ left: 0, width: THINNEST }));
  return changes.map((_, i) => {
    const width = Math.max((Math.abs(at[i + 1] - at[i]) / range) * 100, THINNEST);
    const left = ((Math.min(at[i], at[i + 1]) - low) / range) * 100;
    return { left: Math.min(left, 100 - width), width };
  });
}
