import { useCallback, useRef } from 'react';
import type { InsightsEvent } from '../../api/endpoints';
import { trackFunnel } from '../../lib/trackFunnel';

export type TrackInsights = (event: InsightsEvent) => void;

/**
 * Records what is used on Insights, each thing once a visit: the server keeps one row a day anyway. The tab
 * stays mounted, so a new `visit` object is what starts the count again.
 */
export function useInsightsEvents(visit: object): TrackInsights {
  const sent = useRef({ visit, events: new Set<InsightsEvent>() });
  return useCallback((event) => {
    if (sent.current.visit !== visit) sent.current = { visit, events: new Set() };
    if (sent.current.events.has(event)) return;
    sent.current.events.add(event);
    trackFunnel(event);
  }, [visit]);
}
