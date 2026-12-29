import { rupees } from '../pages/dashboard/rupees';
import type { LedgerView } from './ledgerAddress';

/** The kinds a payment can be filtered by, in the order the Filters menu lists them. */
export const KINDS: readonly { status: string; name: string }[] = [
  { status: 'OK', name: 'Ordinary' },
  { status: 'TRANSFER', name: 'Transfer' },
  { status: 'INVESTMENT_TRANSFER', name: 'Investment' },
  { status: 'REFUND', name: 'Refund' },
  { status: 'REVERSAL', name: 'Reversed' },
  { status: 'DUPLICATE', name: 'Duplicate' },
  { status: 'SUPERSEDED', name: 'Replaced' },
];

/** An amount as it was typed: whole rupees, or with its paise. */
const typed = (n: number) => (Number.isInteger(n) ? rupees(n) : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);

export function amountName({ amountMin: min, amountMax: max }: Pick<LedgerView, 'amountMin' | 'amountMax'>): string | null {
  if (min !== undefined && max !== undefined) return min === max ? typed(min) : `${typed(min)} to ${typed(max)}`;
  if (min !== undefined) return `${typed(min)} or more`;
  return max !== undefined ? `Up to ${typed(max)}` : null;
}

export type FilterKey = 'payee' | 'category' | 'account' | 'type' | 'status' | 'review' | 'intl' | 'amount';

/** Every filter that is on, in words. The names come from the page, which has the lists they are in. */
export function filterNames(view: LedgerView, names: { payee?: string; category?: string; account?: string }): { key: FilterKey; name: string }[] {
  const amount = amountName(view);
  const on: [FilterKey, string | null | undefined | false][] = [
    ['payee', (view.payeeOf || view.personOf) && (names.payee ?? (view.personOf ? "One person's payments" : "One payee's payments"))],
    ['account', view.accountId && (names.account ?? 'One account')],
    ['category', view.categoryId && (names.category ?? 'One category')],
    ['type', view.type && (view.type === 'EXPENSE' ? 'Money out' : 'Money in')],
    ['status', view.status && KINDS.find((k) => k.status === view.status)?.name],
    ['review', view.needsReview && 'Check category'],
    ['intl', view.international !== undefined && (view.international ? 'International' : 'Domestic')],
    ['amount', amount],
  ];
  return on.flatMap(([key, name]) => (name ? [{ key, name }] : []));
}
