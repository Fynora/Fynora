/**
 * People spec Part 4: the amount a share links, typed in the picker. The field starts at the most
 * that fits (what is left of the credit and of the bill); the user can lower it. The phone has the
 * same rules in mobile/src/lib/shareAmount.ts.
 */

const PLAIN = /^\d+(\.\d{1,2})?$/;
const INDIAN_GROUPING = /^\d{1,2}(,\d{2})*,\d{3}(\.\d{1,2})?$/;
const INTERNATIONAL_GROUPING = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/;

function paise(n: number): number {
  return Math.round(n * 100);
}

/** "₹999.50", "₹1,000": exact to the paisa, so a limit it states is one the user can type. */
export function exactRupees(n: number): string {
  const whole = paise(n) % 100 === 0;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export type ShareAmountReading = { ok: true; amount: number } | { ok: false; message: string };

export function readShareAmount(text: string, most: number): ShareAmountReading {
  const typed = text.trim();
  // Commas only as digit grouping, as lib/amountOwed.ts reads them: a keypad that types "," for the
  // point would otherwise turn 12,50 into 1,250.
  const grouped = PLAIN.test(typed) || INDIAN_GROUPING.test(typed) || INTERNATIONAL_GROUPING.test(typed);
  if (!grouped || paise(Number(typed.replace(/,/g, ''))) <= 0) return { ok: false, message: 'Enter an amount, like 500.' };
  const amount = paise(Number(typed.replace(/,/g, ''))) / 100;
  if (paise(amount) > paise(most)) return { ok: false, message: `At most ${exactRupees(most)} fits.` };
  return { ok: true, amount };
}

/** What the field starts with: "1000", or "1000.50" when there are paise. */
export function amountText(n: number): string {
  const p = paise(n);
  return p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2);
}
