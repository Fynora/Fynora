import { useEffect, useState } from 'react';

// Small debounce hook so typing in the search box doesn't fire a query per keystroke —
// the debounced value becomes part of the query key, so TanStack Query only refetches
// once typing settles, and caches each distinct filter combination it's already seen.
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
