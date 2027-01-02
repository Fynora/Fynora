import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { categoriesApi, type SummaryFilters } from '../../api/endpoints';
import { viewOfLink } from '../../lib/ledgerLink';
import { filtersOf, withoutFilters, type LedgerView, type Period } from '../../lib/ledgerView';
import type { AppTabParamList, LedgerDrillThroughFilters } from '../../navigation/types';

interface Shown {
  view: LedgerView;
  /** The dates a search set aside. */
  beforeSearch?: Period;
  /** The link that led here, for the name of the payee it is about. */
  arrived: LedgerDrillThroughFilters | null;
  /** What the search box holds when it was not typed there. A new version refills it. */
  seed: { text: string; version: number };
  /** The last link applied. This tab stays mounted and keeps its link, so it must not apply twice. */
  nonce?: number;
}

const EVERYTHING: LedgerView = { period: { kind: 'all' }, sortOpen: false };

const refill = (seed: Shown['seed'], text: string) => ({ text, version: seed.version + 1 });

function searched(now: Shown, text: string): Shown {
  const q = text.trim();
  const { view, beforeSearch } = now;
  if (q === (view.q ?? '')) return now;
  if (!q) {
    const { q: _, ...rest } = view;
    return { ...now, view: { ...rest, period: beforeSearch ?? view.period }, beforeSearch: undefined };
  }
  if (view.q || view.period.kind === 'all') return { ...now, view: { ...view, q } };
  return { ...now, view: { ...view, q, period: { kind: 'all' } }, beforeSearch: view.period };
}

/**
 * What the Transactions screen shows, and the ways to change it. Asks the server only for the categories.
 * The web page keeps the same in its address (useLedgerAddress.ts).
 */
export function useLedgerView(params: AppTabParamList['Transactions']) {
  const [shown, setShown] = useState<Shown>({ view: EVERYTHING, arrived: null, seed: { text: '', version: 0 } });

  // While drawing, not in an effect: the old list must not be asked for once more under a new link.
  const link = params?.filters;
  const nonce = link?.nonce ?? params?.everything;
  if (nonce !== undefined && nonce !== shown.nonce) {
    const view = link ? viewOfLink(link) : EVERYTHING;
    setShown({ view, arrived: link ?? null, seed: refill(shown.seed, view.q ?? ''), nonce });
  }

  const { data: categories, isPending, isPaused } = useQuery({
    queryKey: ['categories'], queryFn: () => categoriesApi.list(), staleTime: 5 * 60_000,
  });
  const written = shown.view;
  // Without its category the whole month would be asked for, and shown, before the right payments. Not with no
  // connection: this would then wait for good, and the list can say what is wrong.
  const waiting = !!written.categoryName && isPending && !isPaused;
  const view = useMemo<LedgerView>(() => {
    const { categoryName, ...rest } = written;
    const wanted = categoryName?.trim().toLowerCase();
    const categoryId = wanted && categories?.find((c) => c.name.trim().toLowerCase() === wanted)?.id;
    return categoryId ? { ...rest, categoryId } : rest;
  }, [written, categories]);
  const filters = useMemo<SummaryFilters | null>(() => (waiting ? null : filtersOf(view)), [waiting, view]);

  const setPeriod = useCallback((period: Period) => {
    // Dates chosen by hand are the ones to keep, so a search no longer has any to put back.
    setShown((now) => ({ ...now, view: { ...now.view, period }, beforeSearch: undefined }));
  }, []);
  const setFilter = useCallback((patch: Partial<LedgerView>) => {
    setShown((now) => {
      // The name goes with the first change to the category, or it would be read again and put it back.
      const next = { ...now.view, ...patch, ...('categoryId' in patch && { categoryName: undefined }) };
      return { ...now, view: next, arrived: next.payeeOf || next.personOf ? now.arrived : null };
    });
  }, []);
  const setSearch = useCallback((text: string) => setShown((now) => searched(now, text)), []);
  const clearSearch = useCallback(() => {
    setShown((now) => ({ ...searched(now, ''), seed: refill(now.seed, '') }));
  }, []);
  const clearFilters = useCallback(() => {
    setShown((now) => ({ ...now, view: withoutFilters(now.view), arrived: null }));
  }, []);
  const showEverything = useCallback(() => {
    setShown((now) => ({ view: EVERYTHING, arrived: null, seed: refill(now.seed, ''), nonce: now.nonce }));
  }, []);

  return {
    view, filters, categories, arrived: shown.arrived, seed: shown.seed,
    setPeriod, setFilter, setSearch, clearSearch, clearFilters, showEverything,
  };
}
