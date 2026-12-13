import { useLayoutEffect } from 'react';

/**
 * Tells the page whether a card has anything to show. Undefined while the card does not know yet. Told
 * before the screen is drawn, so a card that has just emptied is never seen empty.
 */
export function useReportAvailable(available: boolean | undefined, onAvailable: ((available: boolean) => void) | undefined) {
  useLayoutEffect(() => { if (available !== undefined) onAvailable?.(available); }, [available, onAvailable]);
}
