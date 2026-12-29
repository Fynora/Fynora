import { formatDate } from '../../utils/date';

export function fmt(n: number | null) {
  if (n === null || n === undefined) return '—';
  // Negative amounts must render as "-₹500", not "₹-500".
  return (n < 0 ? '-₹' : '₹') + Math.round(Math.abs(n)).toLocaleString('en-IN');
}

/** Human labels for FinancialProductType. Kept here rather than derived by replacing underscores
 *  so "PPF" and "Fixed Deposit" both read correctly. */
const PRODUCT_LABELS: Record<string, string> = {
  SAVINGS: 'Savings Account', CURRENT: 'Current Account', OVERDRAFT: 'Overdraft',
  WALLET: 'Wallet', CREDIT_CARD: 'Credit Card',
  FIXED_DEPOSIT: 'Fixed Deposit', RECURRING_DEPOSIT: 'Recurring Deposit',
  PPF: 'PPF', EPF: 'EPF', NPS: 'NPS', MUTUAL_FUND: 'Mutual Fund', DEMAT: 'Demat',
  LOAN: 'Loan', INSURANCE: 'Insurance', FOREX_CARD: 'Forex Card', UNKNOWN: 'Unknown account type',
};

export function productLabel(product: string): string {
  return PRODUCT_LABELS[product] ?? product.replace(/_/g, ' ');
}

/** The last four digits of a masked account or card number, or null when it does not end in four. */
export function lastFour(masked: string | null | undefined): string | null {
  return /(\d{4})\s*$/.exec(masked ?? '')?.[1] ?? null;
}

/** A moment in the person's own time: "29 Dec, 11:30 am". */
export function dayAndTime(at: string): string {
  const time = new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return `${formatDate(at, { day: 'numeric', month: 'short' })}, ${time}`;
}

export const payments = (n: number) => `${n.toLocaleString('en-IN')} payment${n === 1 ? '' : 's'}`;

/** An amount as the statement prints it, paise included: "₹53,083.05". */
export function exact(n: number): string {
  return `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "10 Nov 2026", or "10 Nov" without the year. */
export const day = (date: string, withYear = true) =>
  formatDate(date, { day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }) });
