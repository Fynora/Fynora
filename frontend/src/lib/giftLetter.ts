import { firstNameOf } from './firstName';

const MONTHS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

/** The letter's one sentence. A gift runs for 1 to 12 months (backend PlusGiftService). */
export function giftHeadline(months: number): string {
  return `${MONTHS[months - 1] ?? months} ${months === 1 ? 'month' : 'months'} of Plus, with our thanks.`;
}

/** "For Asha", or null when the account has no name to show. */
export function giftAddressee(fullName: string | null): string | null {
  const first = firstNameOf(fullName);
  return first ? `For ${first}` : null;
}
