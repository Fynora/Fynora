import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { Logo } from '../Nav';
import { homeCopy } from './homeCopy';

const SECTIONS: readonly [label: string, href: string][] = [
  [homeCopy.nav.features, '#features'],
  [homeCopy.nav.askFyn, '#ask-fyn'],
  [homeCopy.nav.trust, '#trust'],
  [homeCopy.nav.pricing, '#pricing'],
  [homeCopy.nav.faq, '#faq'],
];

/**
 * The header of the new home page: a floating bar that sticks to the top.
 *
 * It works before any script runs. The bar has its dark backing by default, so it reads over every
 * section; below 1000px the links fold into a `details` element, which the browser opens by itself.
 * Script only adds three things: the backing clears while the page is at the very top (a mark at
 * the top of the page, watched by an IntersectionObserver, sets `data-at-top`; there is no scroll
 * listener), and the phone menu closes after one of its links is followed or on Escape.
 *
 * `top` is that mark. The page owns it and places it (pages/HomeFilm.tsx puts it inside `main`), so
 * this component renders the `header` and nothing beside it. Without a mark the bar keeps its backing.
 *
 * `controls` is the slot for the motion switch. It shows in the wide bar and inside the phone menu.
 * The bar keeps its place even while there is nothing to put in it; the menu has no empty row.
 */
export function HomeHeader({ controls, top }: { controls?: ReactNode; top?: RefObject<Element | null> }) {
  const header = useRef<HTMLElement>(null);

  useEffect(() => {
    const mark = top?.current;
    if (typeof IntersectionObserver === 'undefined' || !mark) return;
    const observer = new IntersectionObserver(([entry]) => {
      header.current?.toggleAttribute('data-at-top', entry.isIntersecting);
    });
    observer.observe(mark);
    return () => observer.disconnect();
  }, [top]);

  const closeAfterLink = (event: MouseEvent<HTMLDetailsElement>) => {
    if ((event.target as Element).closest('a')) event.currentTarget.open = false;
  };
  const closeOnEscape = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return;
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus();
  };

  return (
    <header ref={header} className="hf-header">
      <div className="hf-header-bar">
        <span className="hf-logo">
          <Logo invert />
        </span>
        <nav className="hf-header-nav" aria-label={homeCopy.nav.main}>
          {SECTIONS.map(([label, href]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
        </nav>
        {/* Always there, and as wide as the switch whether or not it holds it (home.css): the
            switch comes a moment after the page is drawn, and the links must not move when it does. */}
        <div className="hf-header-controls">{controls}</div>
        <Link to="/auth" className="hf-header-signin">
          {homeCopy.nav.signIn}
        </Link>
        <Link to="/auth" className="hf-btn hf-btn-small">
          {homeCopy.cta}
        </Link>
        <details className="hf-menu" onClick={closeAfterLink} onKeyDown={closeOnEscape}>
          <summary>
            <Menu size={20} aria-hidden="true" />
            <span className="hf-sr">{homeCopy.nav.menu}</span>
          </summary>
          {/* A landmark of its own: below 1000px the bar's nav is not shown, and this one is. */}
          <nav className="hf-menu-panel" aria-label={homeCopy.nav.menu}>
            {SECTIONS.map(([label, href]) => (
              <a key={href} href={href}>
                {label}
              </a>
            ))}
            <Link to="/auth">{homeCopy.nav.signIn}</Link>
            {controls ? <div className="hf-menu-controls">{controls}</div> : null}
          </nav>
        </details>
      </div>
    </header>
  );
}
