/**
 * Dividing a bill the way the server does (BillSplitService.divide): in whole paise, each person's
 * share rounded down to the paisa, so whatever is left over is the user's. The screen previews with
 * these, so what it shows is what Save stores.
 */

const toPaise = (rupees: number): number => Math.round(rupees * 100);
const toRupees = (paise: number): number => paise / 100;

/** {@code total} by each person's {@code parts}, beside the user's {@code yourParts}. */
export function divideByParts(total: number, parts: number[], yourParts: number): { each: number[]; yours: number } {
  const paise = toPaise(total);
  const all = parts.reduce((a, n) => a + n, 0) + yourParts;
  if (all <= 0) return { each: parts.map(() => 0), yours: total };
  const each = parts.map((n) => Math.floor((paise * n) / all));
  const given = each.reduce((a, n) => a + n, 0);
  return { each: each.map(toRupees), yours: toRupees(paise - given) };
}

/** Everyone one part: {@code people} others and the user. */
export function divideEqually(total: number, people: number): { each: number[]; yours: number } {
  return divideByParts(total, Array.from({ length: people }, () => 1), 1);
}

/** Typed amounts against the bill: their total, how far over it, and what is left as the user's. */
export function partsFit(available: number, amounts: number[]): { total: number; over: number; yours: number } {
  const total = amounts.reduce((a, n) => a + toPaise(n), 0);
  const cap = toPaise(available);
  return { total: toRupees(total), over: toRupees(Math.max(0, total - cap)), yours: toRupees(Math.max(0, cap - total)) };
}

/** ₹1,000 or ₹1,000.50, as the server words it (BillSplitService.rupees): Indian grouping, the paise
 *  only when there are any. A split's parts are exact, so unlike a list's figures they aren't rounded. */
export function exactRupees(n: number): string {
  const paise = Math.abs(toPaise(n));
  const whole = Math.floor(paise / 100).toLocaleString('en-IN');
  const rest = paise % 100;
  return (n < 0 ? '-₹' : '₹') + whole + (rest ? `.${String(rest).padStart(2, '0')}` : '');
}
