import { useEffect, useRef, useSyncExternalStore } from 'react';
import { OfferBanner } from './landing/OfferBanner';
import { AskFynSection } from './landing/home/AskFynSection';
import { CategoriesSection } from './landing/home/CategoriesSection';
import { EndingSection } from './landing/home/EndingSection';
import { FaqSection } from './landing/home/FaqSection';
import { FilmSection } from './landing/home/FilmSection';
import { HomeFooter } from './landing/home/HomeFooter';
import { HomeHeader } from './landing/home/HomeHeader';
import { NeverSection } from './landing/home/NeverSection';
import { PricingSection } from './landing/home/PricingSection';
import { RemembersSection } from './landing/home/RemembersSection';
import { homeCopy } from './landing/home/homeCopy';
import { useCanonical } from '../hooks/useCanonical';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePageDescription } from '../hooks/usePageDescription';
import { useRobotsNoindex } from '../hooks/useRobotsNoindex';
import { HOME_TITLE, SITE_DESCRIPTION } from '../lib/siteUrl';
import './landing/home/home.css';

/** For `useSyncExternalStore`: whether this is a browser never changes, so nothing to listen to. */
const neverChanges = () => () => {};

/**
 * The new home page. Bundled only when the build switch is on (scripts/homeFilmSwitch.mjs).
 * `data-home-film` marks its root for the build checks.
 *
 * This is the plain page: ordinary markup and CSS, every word on it visible, nothing that needs
 * script to be read. The film is added on top of this markup later, and creates none of its own.
 *
 * Everything at the top level sits in a landmark: the skip link, an `aside` for the offer strip,
 * the header, `main` and the footer. There is no fixed bar at the bottom of a phone screen and no
 * spacer for one.
 */
export default function HomeFilm() {
  // The header is clear only while this mark, at the very top of the page, is on screen.
  const top = useRef<HTMLSpanElement>(null);
  const root = useRef<HTMLDivElement>(null);

  // The build's page for "/" is prerendered, and the app replaces it with this one when it
  // starts. Seen in WebKit: on that replacement the browser's scroll anchoring moved the reader
  // 2530px down, so a reload never came back to its place and a link to a section sometimes
  // ended far past it. So this page arrives marked `data-swap`, for which home.css switches
  // anchoring off, and with nothing in the new page to hold on to the browser stays where it is.
  // The prerendered page is never marked (it is written with the server's answer, false):
  // measured in Chromium, switching anchoring off there too left a reload 28px out, because the
  // browser could no longer keep the reader's place while the fonts arrived.
  const inBrowser = useSyncExternalStore(neverChanges, () => true, () => false);

  useCanonical('/');
  useDocumentTitle(HOME_TITLE);
  usePageDescription(HOME_TITLE, SITE_DESCRIPTION);
  useRobotsNoindex(false);

  // A visitor can arrive with a fragment already in the address: a shared link such as /#pricing,
  // or a tap on a link in the prerendered page before this one mounted. The browser looked for
  // that id before these sections existed, so it is honoured here. A fragment that names nothing
  // on this page, such as the retired #difference, does nothing.
  //
  // First the page drops the mark it arrived with (see `data-swap` below): it is in place now.
  // The mark is taken off the element itself. React does not put it back, because the value it
  // was given for it never changes.
  useEffect(() => {
    root.current?.removeAttribute('data-swap');
    const fragment = window.location.hash.slice(1);
    if (!fragment) return;
    let id: string;
    try {
      id = decodeURIComponent(fragment);
    } catch {
      return;
    }
    document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <div ref={root} className="marketing home-film" data-home-film="" data-swap={inBrowser ? '' : undefined}>
      <a href="#main-content" className="hf-skip">
        {homeCopy.nav.skipToContent}
      </a>
      {/* The offer strip. Empty, and so not drawn, while no offer is live. */}
      <aside className="hf-strips">
        <OfferBanner />
      </aside>
      <HomeHeader top={top} />
      <main id="main-content">
        {/* Inside main so that nothing at the top level is outside a landmark. It is placed
            against the page root, not main, so it still marks the very top of the page. */}
        <span ref={top} className="hf-top-sentinel" aria-hidden="true" />
        <FilmSection />
        <CategoriesSection />
        <RemembersSection />
        <AskFynSection />
        <NeverSection />
        <PricingSection />
        <FaqSection />
        <EndingSection />
      </main>
      <HomeFooter />
    </div>
  );
}
