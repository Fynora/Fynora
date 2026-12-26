import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { NavigationType, useNavigationType } from 'react-router-dom';
import { OfferBanner } from './landing/OfferBanner';
import { SiteFooter } from './landing/SiteFooter';
import { AskFynSection } from './landing/home/AskFynSection';
import { CategoriesSection } from './landing/home/CategoriesSection';
import { EndingSection } from './landing/home/EndingSection';
import { FaqSection } from './landing/home/FaqSection';
import { FilmSection } from './landing/home/FilmSection';
import { HomeHeader } from './landing/home/HomeHeader';
import { NeverSection } from './landing/home/NeverSection';
import { PricingSection } from './landing/home/PricingSection';
import { MoreSection } from './landing/home/MoreSection';
import { RemembersSection } from './landing/home/RemembersSection';
import { MotionSwitch } from './landing/home/controls';
import { setFilmStep } from './landing/home/filmStep';
import { home } from './landing/landing-config';
import type { HomeMotion, MotionState } from './landing/home/motion';
import { setMotionOff } from './landing/home/motionChoice';
import { useTopShiftGuard } from './landing/home/useTopShiftGuard';
import { useCanonical } from '../hooks/useCanonical';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePageDescription } from '../hooks/usePageDescription';
import { useRobotsNoindex } from '../hooks/useRobotsNoindex';
import { HOME_TITLE, SITE_DESCRIPTION } from '../lib/siteUrl';
import './landing/home/home.css';

/** For `useSyncExternalStore`: whether this is a browser never changes, so nothing to listen to. */
const neverChanges = () => () => {};

/** What the page knows before the film has looked at the screen: plain, and no film to offer. */
const NO_FILM: MotionState = { film: false, canRun: false, reason: null, step: 0 };

/**
 * The home page. `data-home-film` marks its root for the build checks and the browser checks.
 *
 * This is the plain page: ordinary markup and CSS, every word on it visible, nothing that needs
 * script to be read. The film (landing/home/motion) is laid over this markup after the page is
 * drawn, where the screen and the visitor allow it, and creates no markup of its own.
 *
 * Everything at the top level sits in a landmark: the skip link, an `aside` for the offer strip,
 * the header, `main` and the footer. There is no fixed bar at the bottom of a phone screen and no
 * spacer for one.
 */
export default function Landing() {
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

  // A strip above this page that opens or closes after the visitor has scrolled (the app shell's
  // "Get the app" strip) keeps its place at the top, and what they are reading keeps its place
  // on the screen. The offer strip is inside this page, and there the browser keeps the place.
  // The same for a visitor who scrolled the server's page before this one took its place with
  // the strip above it: the server's page is found by the mark both carry.
  useTopShiftGuard(root, '[data-home-film]');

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

  // The film. Its code is asked for a frame after the page is drawn, so the page never waits for
  // it, and whatever goes wrong with it (the file not arriving, an error as it starts) leaves the
  // plain page, which is complete without it. This effect comes after the one above on purpose:
  // a visitor sent to a section further down is already there when the film looks, and the film
  // does not start under a visitor who is not at the top.
  //
  // While the film shows, its four steps are not one under another on the page: they share one
  // screen and scrolling moves between them. So a link to one of them cannot be left to the
  // browser, which would scroll to where the element happens to be drawn. The film says where
  // that step is; every other link, and every link while the page is plain, stays the browser's.
  //
  // The film is ended in a layout effect's cleanup, not this effect's. As it ends it notes where
  // the visitor was, for when they come back with Back, and the app scrolls the next page to its
  // top in a layout effect of its own (ScrollToTop). Seen in Chromium: ended from this effect's
  // cleanup, the film read a page already scrolled to 0.
  //
  // What the film says about itself is kept here for the controls that depend on it: the motion
  // switch, which is offered only where the film can run, and the rail and Skip, which are drawn
  // only while the film is on. The step the film is at changes as the visitor scrolls, and only
  // the rail reads it: it goes to filmStep, which the rail listens to, so a change of step alone
  // draws the rail again and not the page.
  const [motion, setMotion] = useState<MotionState>(NO_FILM);
  const running = useRef<HomeMotion | undefined>(undefined);
  // How the visitor came to this page, noted once: only after Back or Forward does the browser
  // put them at the height they left at, and the film is told so.
  const back = useRef(useNavigationType() === NavigationType.Pop);
  useLayoutEffect(
    () => () => {
      running.current?.stop();
      running.current = undefined;
    },
    [],
  );
  useEffect(() => {
    const page = root.current;
    if (!page) return;
    let gone = false;

    const told = (next: MotionState) => {
      if (gone) return;
      setFilmStep(next.film ? next.step : 0);
      setMotion((was) => (was.film === next.film && was.canRun === next.canRun && was.reason === next.reason ? was : next));
    };
    const frame = requestAnimationFrame(() => {
      import('./landing/home/motion')
        .then((film) => {
          if (!gone) running.current = film.startHomeMotion(page, told, { back: back.current });
        })
        .catch(() => {});
    });

    const follow = (event: MouseEvent) => {
      const film = running.current;
      if (!film || event.defaultPrevented || event.button !== 0) return;
      // A step of the rail. Its buttons do nothing by themselves: only the film knows where a
      // step is. The address is left alone, since a step of the film has no address of its own.
      const part = event.target instanceof Element ? event.target.closest('[data-rail]') : null;
      if (part) {
        const step = Number(part.getAttribute('data-rail'));
        const y = film.yForStep(step);
        if (y === null) return;
        window.scrollTo({ top: y });
        // At the first step the rail is not on the screen, and a button left holding the
        // keyboard's focus would be a hidden one: the next Tab would start from wherever the
        // browser then chose. So the keyboard goes to what that step shows, the headline.
        if (step === 0) page.querySelector<HTMLElement>('[data-scene="hero"] h1')?.focus({ preventScroll: true });
        return;
      }
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      const href = link?.getAttribute('href');
      if (!link || !href || link.target === '_blank') return;
      let id: string;
      try {
        id = decodeURIComponent(href.slice(1));
      } catch {
        return;
      }
      const y = film.yFor(id);
      if (y === null) return;
      event.preventDefault();
      // What the browser would have done with the address, so Back and a copied link still work.
      if (window.location.hash !== href) window.history.pushState(window.history.state, '', href);
      window.scrollTo({ top: y });
      // And the other thing the browser would have done: the keyboard goes where the link went.
      // The link itself is about to leave the screen with its step.
      document.getElementById(id)?.querySelector<HTMLElement>('h1, h2')?.focus({ preventScroll: true });
    };
    page.addEventListener('click', follow);

    return () => {
      gone = true;
      setFilmStep(0);
      cancelAnimationFrame(frame);
      page.removeEventListener('click', follow);
      running.current?.stop();
      running.current = undefined;
    };
  }, []);

  return (
    <div ref={root} className="marketing home-film" data-home-film="" data-swap={inBrowser ? '' : undefined}>
      <a href="#main-content" className="hf-skip">
        {home.nav.skipToContent}
      </a>
      {/* The offer strip. Empty, and so not drawn, while no offer is live. */}
      <aside className="hf-strips">
        <OfferBanner />
      </aside>
      {/* The switch is offered only where the film can run. Where it cannot, the header is given
          nothing: its bar keeps the switch's place empty (so the links never move), and its menu
          gets no row for it. */}
      <HomeHeader top={top} controls={motion.canRun ? <MotionSwitch state={motion} onChange={setMotionOff} /> : undefined} />
      <main id="main-content">
        {/* Inside main so that nothing at the top level is outside a landmark. It is placed
            against the page root, not main, so it still marks the very top of the page. */}
        <span ref={top} className="hf-top-sentinel" aria-hidden="true" />
        <FilmSection film={motion.film} />
        <CategoriesSection />
        <RemembersSection film={motion.film} />
        <MoreSection />
        <AskFynSection />
        <NeverSection />
        <PricingSection />
        <FaqSection />
        <EndingSection />
      </main>
      <SiteFooter />
    </div>
  );
}
