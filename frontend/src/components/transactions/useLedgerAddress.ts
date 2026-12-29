import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { categoriesApi, type SummaryFilters } from '../../api/endpoints';
import { datesOf, filtersOf, periodOf, readView, withoutFilters, writeView, type LedgerView, type Period } from '../../lib/ledgerAddress';
import { categoryIdByName } from '../../lib/ledgerUrlFilters';

/** What rides beside the address and not in it: the dates a search set aside, and the name of the payee a
 *  "See all" link is about (lib/payeePattern's SeeAllState), which must not appear in an address. */
interface Beside {
  beforeSearch?: { from?: string; to?: string };
  payee?: unknown;
  incoming?: unknown;
}

/** The address of the Transactions page and the ways to change it. Asks the server for nothing. */
export function useLedgerNavigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const view = useMemo(() => readView(new URLSearchParams(location.search)), [location.search]);
  const beside = (location.state ?? {}) as Beside;

  // Leaving one person's or payee's payments is going somewhere else, so Back returns to them. A filter is not.
  const leaves = (next: LedgerView) => !!(view.payeeOf || view.personOf) && !next.payeeOf && !next.personOf;

  function go(next: LedgerView, state: Beside, replace: boolean) {
    const search = writeView(next).toString();
    void navigate({ search: search && `?${search}` }, { replace, state });
  }

  return {
    view,
    setPeriod: (period: Period) => {
      // Dates chosen by hand are the ones to keep, so a search no longer has any to put back.
      const { beforeSearch: _, ...rest } = beside;
      go({ ...view, period }, rest, false);
    },
    setFilter: (patch: Partial<LedgerView>) => {
      const next = { ...view, ...patch };
      const { payee: _, incoming: __, ...rest } = beside;
      go(next, next.payeeOf || next.personOf ? beside : rest, !leaves(next));
    },
    setSearch: (text: string) => {
      const q = text.trim();
      if (q === (view.q ?? '')) return;
      const { beforeSearch, ...rest } = beside;
      if (!q) {
        const period = beforeSearch ? periodOf(beforeSearch.from, beforeSearch.to) : view.period;
        go({ ...view, q: undefined, period }, rest, true);
      } else if (view.q || view.period.kind === 'all') {
        go({ ...view, q }, beside, true);
      } else {
        const { dateFrom: from, dateTo: to } = datesOf(view.period);
        go({ ...view, q, period: { kind: 'all' } }, { ...rest, beforeSearch: { from, to } }, true);
      }
    },
    clearFilters: () => {
      const { payee: _, incoming: __, ...rest } = beside;
      const next = withoutFilters(view);
      go(next, rest, !leaves(next));
    },
    showEverything: () => {
      go({ period: { kind: 'all' }, sortOpen: false }, {}, false);
    },
  };
}

/** The same with a category given by name turned into an id. `filters` is null until that is known: without
 *  it the whole month would be asked for, and shown, before the category's own payments. */
export function useLedgerAddress() {
  const address = useLedgerNavigation();
  const { view: written, setFilter } = address;
  const { data: categories, isError } = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list() });
  const waiting = !!written.categoryName && !categories && !isError;

  const view = useMemo<LedgerView>(() => {
    const { categoryName, ...rest } = written;
    if (!categoryName) return rest;
    const categoryId = categoryIdByName(categories, categoryName);
    return categoryId ? { ...rest, categoryId } : rest;
  }, [written, categories]);
  const filters = useMemo<SummaryFilters | null>(() => (waiting ? null : filtersOf(view)), [waiting, view]);

  return {
    ...address,
    view,
    filters,
    categories,
    setFilter: (patch: Partial<LedgerView>) => {
      // The name goes with the first change to the category, or it would be read again and put it back.
      setFilter('categoryId' in patch ? { ...patch, categoryName: undefined } : patch);
    },
  };
}
