import { useEffect, type RefObject } from 'react';

/**
 * Keeps what the visitor is reading in place when something above the page changes height after
 * they have scrolled: the "Get the app" strip that the app shell puts above every page, for one,
 * appears a moment after load.
 *
 * It watches the page root's distance from the top of the document. When that distance changes by
 * some amount while the visitor is scrolled down, it moves the scroll position by the same amount,
 * inside the same ResizeObserver callback, so the correction lands before the frame is drawn.
 * At the very top of the page nothing is corrected: the strip simply takes its place there.
 *
 * What it watches: everything that sits before the root in its parent, and every element that
 * holds the root, up to `body`. The holders are what catch a strip that is added or removed
 * (their own height changes); the siblings catch one that only grows or shrinks.
 *
 * It listens to no scroll event and creates no element.
 */
export function useTopShiftGuard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver === 'undefined') return;

    let last = root.offsetTop;
    const observer = new ResizeObserver(() => {
      const now = root.offsetTop;
      const moved = now - last;
      last = now;
      if (moved !== 0 && window.scrollY > 0) window.scrollBy(0, moved);
    });

    for (let el = root.previousElementSibling; el; el = el.previousElementSibling) observer.observe(el);
    for (let el = root.parentElement; el; el = el.parentElement) {
      observer.observe(el);
      if (el === document.body) break;
    }
    return () => observer.disconnect();
  }, [ref]);
}
