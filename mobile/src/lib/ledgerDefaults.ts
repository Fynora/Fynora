import type { PagedResponse, TransactionFilters } from '../api/endpoints';
import type { Transaction } from '../types';

export const LEDGER_PAGE_SIZE = 20;

/**
 * The exact filters Ledger's useInfiniteQuery sends on a fresh mount (no search keyword typed, no
 * type filter chosen). Shared so Dashboard's prefetch-on-focus hook (usePrefetchAdjacentScreens)
 * can warm ['transactions', DEFAULT_LEDGER_FILTERS] under this EXACT key -- a prefetch built from a
 * near-identical object is a cache miss with extra network calls, not a warm cache -- and so the
 * query persister can tell this one list apart from every search and filter variant.
 *
 * Kept out of LedgerScreen.tsx so the api layer (queryPersistence.ts) can read it without
 * importing a screen.
 */
export const DEFAULT_LEDGER_FILTERS: TransactionFilters = {
  size: LEDGER_PAGE_SIZE,
  sortField: 'date',
  sortDir: 'desc',
};

/**
 * What one page request is identified by. The first page is the number 0. Every later page names
 * the last row already held (`after`) and also carries its page number.
 *
 * A page number alone counts rows from the top of the list, so a transaction added or deleted on
 * the server between two requests (an import finishing, an edit on another device) shifted every
 * later page by one row: the next page repeated a row, or stepped over one. `after` asks for "the
 * rows that follow this one", which does not count from the top. The number still goes along for a
 * server that does not know `after` and pages by number.
 *
 * A bare number can also come back from a cache saved by an older build (queryPersistence).
 */
export type LedgerPageParam = number | { page: number; after: string };

/** The request params for one page param -- shared with the Dashboard prefetch, like the two below. */
export function ledgerPageRequest(pageParam: LedgerPageParam): { page: number; after?: string } {
  return typeof pageParam === 'number' ? { page: pageParam } : { page: pageParam.page, after: pageParam.after };
}

/** Exported for the same reason as DEFAULT_LEDGER_FILTERS -- prefetchInfiniteQuery needs the
 *  identical pagination cursor logic the screen's own useInfiniteQuery uses, so a
 *  prefetched page and a screen-fetched page agree on whether there's a next one.
 *
 *  "Is there more" stays `page + 1 < totalPages` whichever way the server answered: paged by
 *  number it reports this page's number against the whole list, and continued from a row it
 *  reports page 0 of what is left. The next page's own number is therefore counted here, from the
 *  pages already held, not read off the response. */
export function getLedgerNextPageParam(
  lastPage: PagedResponse<Transaction>,
  allPages: PagedResponse<Transaction>[],
): LedgerPageParam | undefined {
  if (lastPage.page + 1 >= lastPage.totalPages) return undefined;
  const lastRow = lastPage.content[lastPage.content.length - 1];
  // No row to continue from (a page that came back empty while more is promised): by number.
  return lastRow ? { page: allPages.length, after: lastRow.id } : allPages.length;
}

/**
 * Whether two Ledger searches ask for the same thing apart from the typed search. While a newly
 * typed search loads, the list keeps the results it already shows only when this holds; any other
 * change (a type, a status, a date range, a filter arriving from another screen) is a different
 * list, so it shows its loading state rather than the old rows.
 */
export function differsOnlyInKeyword(a: TransactionFilters, b: TransactionFilters): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof TransactionFilters)[]);
  keys.delete('keyword');
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}
