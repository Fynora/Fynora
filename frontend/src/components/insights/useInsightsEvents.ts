import { useCallback, useRef } from 'react';
import type { InsightsEvent } from '../../api/endpoints';
import { trackFunnel } from '../../lib/trackFunnel';

export type TrackInsights = (event: InsightsEvent) => void;

/** Records what is used on the Insights page, each thing once a visit: the server keeps one row a day anyway. */
export function useInsightsEvents(): TrackInsights {
  const sent = useRef(new Set<InsightsEvent>());
  return useCallback((event) => {
    if (sent.current.has(event)) return;
    sent.current.add(event);
    trackFunnel(event);
  }, []);
}
