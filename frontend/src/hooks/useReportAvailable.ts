import { useEffect } from 'react';

/** Tells the page whether a card has anything to show. Undefined while the card does not know yet. */
export function useReportAvailable(available: boolean | undefined, onAvailable: ((available: boolean) => void) | undefined) {
  useEffect(() => { if (available !== undefined) onAvailable?.(available); }, [available, onAvailable]);
}
