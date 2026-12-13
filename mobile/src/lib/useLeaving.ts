import { useEffect, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';

/** How long a finished item takes to close. */
export const LEAVE_MS = 300;

interface Kept<T> { item: T; leaving: boolean }

/**
 * The items, with any that have just gone kept in their old place for a moment, so they close instead of
 * vanishing. Under reduced motion they go at once. The web app's copy is frontend/src/hooks/useLeaving.ts.
 */
export function useLeaving<T>(items: T[], keyOf: (item: T) => string): Kept<T>[] {
  const still = useReducedMotion();
  const ids = items.map(keyOf).join('\n');
  const [last, setLast] = useState({ ids, items });
  const [gone, setGone] = useState<{ item: T; at: number }[]>([]);
  if (ids !== last.ids) {
    const now = new Set(items.map(keyOf));
    setLast({ ids, items });
    setGone(still ? [] : last.items.flatMap((item, at) => (now.has(keyOf(item)) ? [] : [{ item, at }])));
  }

  useEffect(() => {
    if (gone.length === 0) return;
    const timer = setTimeout(() => setGone([]), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [gone]);

  const out: Kept<T>[] = items.map((item) => ({ item, leaving: false }));
  for (const { item, at } of gone) out.splice(at, 0, { item, leaving: true });
  return out;
}
