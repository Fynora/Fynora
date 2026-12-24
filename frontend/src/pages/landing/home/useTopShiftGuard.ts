import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * The mark the page root carries while something stands above it. React never writes this
 * attribute, so it is the guard's to put on and take off. home.css reads it: on a short or very
 * narrow screen the page's own offer strip steps aside while another strip is above the page.
 */
const ABOVE = 'data-strip-above';

/** Whether the browser put the visitor back at a place they had before: a reload, Back or Forward. */
function putBack(): boolean {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return entry?.type === 'reload' || entry?.type === 'back_forward';
  } catch {
    return false;
  }
}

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
 * `standIn` is for a page that takes the place of one the server sent: a selector that finds the
 * server's page root while it is still in the document. A visitor on a slow connection reads and
 * scrolls that page before the script has run. The script then draws the page again, and the
 * strip with it, in one go: nothing changes height afterwards for the watching above to see.
 * Measured in Chromium and WebKit on a 390px phone before this: what the visitor was reading
 * jumped down by the strip's 61px. So where the server's page started is noted while this one is
 * first rendered, and once this one is in the document the scroll position is moved by the
 * difference, before the frame is drawn. Not after a reload, Back or Forward: there the browser
 * has put the visitor back at a height they had with the strip already showing.
 *
 * While anything stands above the page, the root carries the mark `data-strip-above`, put on
 * before the first frame and kept up to date from the same watching.
 *
 * It listens to no scroll event and creates no element.
 */
export function useTopShiftGuard(ref: RefObject<HTMLElement | null>, standIn?: string): void {
  // Read once, in the first render, when the server's page is still what the document holds.
  const [sent] = useState<{ top: number; y: number } | null>(() => {
    if (!standIn || typeof document === 'undefined') return null;
    const page = document.querySelector<HTMLElement>(standIn);
    return page ? { top: page.offsetTop, y: window.scrollY } : null;
  });
  const settled = useRef(false);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    // Before the first frame: the stylesheet lays the page out differently under a strip.
    root.toggleAttribute(ABOVE, root.offsetTop > 0);
    if (settled.current) return;
    settled.current = true;
    if (sent === null) return;
    // Taking the server's page's place must not move the reader. Seen in WebKit at 1440x860 and
    // 390x800, with the two pages equally tall: a reader within the first section's height of
    // the page's foot was moved up to exactly that far from the foot (from 11149 to 8619 on a
    // page whose first section is 2530 tall), so a reload near the foot never came back to its
    // place. Chromium left them where they were. The first measurement after the swap already
    // finds the reader moved and the page whole. That first section is the one whose size the
    // stylesheet asks about (`container-type`), which would fit WebKit laying the page out once
    // without it; that was not measured.
    if (window.scrollY !== sent.y) window.scrollTo(0, sent.y);
    if (sent.y <= 0 || putBack()) return;
    const moved = root.offsetTop - sent.top;
    if (moved !== 0) window.scrollBy(0, moved);
  }, [ref, sent]);

  useEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver === 'undefined') return;

    let last = root.offsetTop;
    const observer = new ResizeObserver(() => {
      const now = root.offsetTop;
      const moved = now - last;
      last = now;
      root.toggleAttribute(ABOVE, now > 0);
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
