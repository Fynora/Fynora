import type { LedgerDrillThroughFilters } from '../navigation/types';
import { periodOf, type LedgerView } from './ledgerView';

/** What a link from another screen asks Transactions to show. Everything it does not carry is off. */
export function viewOfLink(link: LedgerDrillThroughFilters): LedgerView {
  const { categoryId, categoryName, accountId, payeeOf, personOf } = link;
  const q = link.keyword?.trim();
  return {
    period: periodOf(link.dateFrom, link.dateTo),
    sortOpen: false,
    ...(q && { q }),
    ...(categoryId ? { categoryId } : categoryName && { categoryName }),
    ...(accountId && { accountId }),
    ...(payeeOf && { payeeOf }),
    ...(personOf && { personOf }),
  };
}
