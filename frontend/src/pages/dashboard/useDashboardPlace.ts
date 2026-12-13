import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/** Where someone was on the dashboard when they opened a category's payments. */
export interface DashboardPlace {
  month: string | null;
  /** The chosen part of the bar. */
  part: string | null;
  /** How far down the page. */
  y: number;
}

interface HistoryState { usr?: Record<string, unknown> | null }

/**
 * Lets Back return to the same month, the same part of the bar and the same height. The place is kept in this
 * visit's own history entry, so a new visit, or another tab, starts afresh.
 *
 * @param ready whether the page has its content: only then is it tall enough to go back down
 */
export function useDashboardPlace(ready: boolean) {
  const state = useLocation().state as { dashboardPlace?: DashboardPlace } | null;
  const [start] = useState<DashboardPlace | null>(state?.dashboardPlace ?? null);
  const returned = useRef(false);

  useLayoutEffect(() => {
    if (!ready || !start || returned.current) return;
    returned.current = true;
    window.scrollTo(0, start.y);
  }, [ready, start]);

  /** Call as the payments open, before the page changes. `usr` is where the router keeps an entry's own state. */
  const remember = useCallback((place: Omit<DashboardPlace, 'y'>) => {
    const now = window.history.state as HistoryState | null;
    window.history.replaceState({ ...now, usr: { ...now?.usr, dashboardPlace: { ...place, y: window.scrollY } } }, '');
  }, []);

  return { start, remember };
}
