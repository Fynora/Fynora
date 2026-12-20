import { useLayoutEffect, useRef } from 'react';

/**
 * Runs `focus` when `view` changes: the button that was just pressed is gone by then, and the
 * browser would drop focus to the top of the page. Never on a page load. Compared with the last
 * view rather than skipping a first run, because StrictMode runs effects twice in development.
 */
export function useFocusOnChange(view: string, focus: () => void) {
  const lastView = useRef(view);
  // A layout effect, so that the new view is never on the page without its focus.
  useLayoutEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    focus();
  });
}
