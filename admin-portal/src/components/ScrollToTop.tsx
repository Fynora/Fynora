import { useLayoutEffect, useRef } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router-dom';

/**
 * Opens every page at its top. A router link swaps the page without loading a new document, so the
 * browser keeps the scroll position: following a link from low on one page opened the next one part
 * way down. The customer web app has the same component (frontend/src/components/ScrollToTop.tsx).
 *
 * A link to the page already shown counts too, when its address has no query or section: choosing
 * "Privacy" in the footer of the Privacy page looked like a dead link. A change of query alone is a
 * tab, filter or search on the same page, which keeps its place. Back and Forward (POP) are left to
 * the browser, which returns to the height the page was left at, and so is the first page shown, so
 * that a reload keeps its place.
 *
 * Render it before <Routes>. Its layout effect then runs ahead of the new page's own effects, so a
 * page that goes to one of its rows (Layout Intelligence, Background jobs) still lands there.
 */
export function ScrollToTop() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const shown = useRef(location);

  useLayoutEffect(() => {
    const previous = shown.current;
    if (previous.key === location.key) return;
    shown.current = location;
    if (navigationType === NavigationType.Pop) return;

    const anotherPage = previous.pathname !== location.pathname;
    const samePageAgain = !previous.search && !location.search && !location.hash;
    if (anotherPage || samePageAgain) window.scrollTo(0, 0);
  }, [location, navigationType]);

  return null;
}
