import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { APP_STORE_URL } from '../../../lib/openInApp';
import { playQrPath, playStoreLink } from '../../../lib/playStoreLink';
import { footer, home } from '../landing-config';
import { HomeHeader } from './HomeHeader';

const show = (controls?: React.ReactNode) =>
  render(
    <MemoryRouter>
      <HomeHeader controls={controls} />
    </MemoryRouter>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('HomeHeader', () => {
  it('offers five section links, sign in and one sign-up label', () => {
    show();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    // The links of the bar itself. "Get the app" comes after them and holds two more, to the stores.
    const sections = [...nav.querySelectorAll(':scope > a')];
    // "Features" opens the block that lists what else the product does, not the one feature
    // ("Correct it once") whose section happens to carry the name `features`.
    expect(sections.map((a) => a.getAttribute('href'))).toEqual([
      '#more-features',
      '#ask-fyn',
      '#trust',
      '#pricing',
      '#faq',
    ]);
    expect(sections.map((a) => a.textContent)).toEqual([
      'Features',
      'Ask Fyn',
      'Trust',
      'Pricing',
      'FAQ',
    ]);
    expect(screen.getAllByRole('link', { name: 'Import a statement' })[0]).toHaveAttribute('href', '/auth');
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/auth');
    expect(screen.queryByText(/get started|start free|sign up/i)).toBeNull();
  });

  it('links the logo to the home page', () => {
    show();
    expect(screen.getByRole('link', { name: /Fynora/ })).toHaveAttribute('href', '/');
  });

  it('keeps the phone menu usable without JavaScript', () => {
    show();
    const menu = document.querySelector('details.hf-menu');
    expect(menu).not.toBeNull();
    expect(menu).not.toHaveAttribute('open');
    expect(menu?.querySelector('summary')).toHaveAccessibleName('Menu');
    // Five sections, sign in, and the two stores.
    expect(within(menu as HTMLElement).getAllByRole('link', { hidden: true })).toHaveLength(8);
  });

  describe('Get the app', () => {
    const getApp = () => document.querySelector('.hf-header-nav details.hf-getapp') as HTMLDetailsElement;

    it('sits in the bar after the section links, closed, and holds both stores with a code each', () => {
      show();
      const details = getApp();
      expect(details).not.toBeNull();
      expect(details.open).toBe(false);
      expect(details.previousElementSibling).toHaveAttribute('href', '#faq');
      expect(details.querySelector('summary')).toHaveTextContent(footer.appLabel);
      expect(details).toHaveTextContent(home.nav.scanHint);

      const inside = within(details);
      const play = inside.getByRole('link', { name: footer.playStoreCta, hidden: true });
      const apple = inside.getByRole('link', { name: footer.appStoreCta, hidden: true });
      // Its own placement, so installs from the bar are counted apart from the footer's.
      expect(play).toHaveAttribute('href', playStoreLink('/', 'header'));
      expect(apple).toHaveAttribute('href', APP_STORE_URL);
      for (const link of [play, apple]) {
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      }
      expect(inside.getByAltText(footer.playQrAlt)).toHaveAttribute('src', playQrPath('/'));
      expect(inside.getByAltText(footer.appStoreQrAlt).getAttribute('src')).toBeTruthy();
    });

    // The store opens in a new tab. Coming back, the visitor finds the page, not a panel over it.
    it('closes once one of its store links is followed', () => {
      show();
      const details = getApp();
      details.open = true;
      const link = within(details).getByRole('link', { name: footer.appStoreCta, hidden: true });
      link.addEventListener('click', (event) => event.preventDefault());
      fireEvent.click(link.querySelector('img')!);
      expect(details.open).toBe(false);
    });

    it('closes on Escape and hands focus back to its button', () => {
      show();
      const details = getApp();
      details.open = true;
      fireEvent.keyDown(within(details).getByRole('link', { name: footer.playStoreCta, hidden: true }), { key: 'Escape' });
      expect(details.open).toBe(false);
      expect(details.querySelector('summary')).toHaveFocus();
    });

    it('closes when something outside it is pressed, and stays open for a press inside it', () => {
      show();
      const details = getApp();
      details.open = true;
      fireEvent.pointerDown(details.querySelector('.hf-getapp-panel')!);
      expect(details.open).toBe(true);
      fireEvent.pointerDown(screen.getByRole('banner'));
      expect(details.open).toBe(false);
    });

    it('closes when the keyboard moves on past it, and not when focus only leaves the page', () => {
      show();
      const details = getApp();
      details.open = true;
      const last = within(details).getByRole('link', { name: footer.appStoreCta, hidden: true });
      fireEvent.focusOut(last, { relatedTarget: null });
      expect(details.open).toBe(true);
      fireEvent.focusOut(last, { relatedTarget: within(details).getByRole('link', { name: footer.playStoreCta, hidden: true }) });
      expect(details.open).toBe(true);
      fireEvent.focusOut(last, { relatedTarget: screen.getAllByRole('link', { name: 'Sign in' })[0] });
      expect(details.open).toBe(false);
    });

    it('is in the phone menu as the two store links, with no codes: a phone cannot scan itself', () => {
      show();
      const menu = within(document.querySelector('details.hf-menu') as HTMLElement);
      expect(menu.getByRole('link', { name: footer.playStoreCta, hidden: true })).toHaveAttribute(
        'href',
        playStoreLink('/', 'header'),
      );
      expect(menu.getByRole('link', { name: footer.appStoreCta, hidden: true })).toHaveAttribute('href', APP_STORE_URL);
      expect(menu.queryByAltText(footer.playQrAlt)).toBeNull();
      expect(menu.queryByAltText(footer.appStoreQrAlt)).toBeNull();
    });
  });

  it('renders the controls slot in the bar and in the phone menu', () => {
    show(<button>probe</button>);
    expect(screen.getAllByRole('button', { name: 'probe', hidden: true })).toHaveLength(2);
    const menu = document.querySelector('details.hf-menu') as HTMLElement;
    expect(within(menu).getAllByRole('button', { name: 'probe', hidden: true })).toHaveLength(1);
  });

  // The controls arrive a moment after the page is drawn. The bar keeps their place from the
  // start, so its links stand still when they come; the menu gets no empty row.
  it('keeps the controls’ place in the bar, empty, and gives the menu no empty row, when there are no controls', () => {
    show();
    const slot = document.querySelector('.hf-header-bar > .hf-header-controls');
    expect(slot).not.toBeNull();
    expect(slot).toBeEmptyDOMElement();
    expect(slot!.previousElementSibling).toHaveClass('hf-header-nav');
    expect(document.querySelector('.hf-menu-controls')).toBeNull();
  });

  it('closes the phone menu when one of its links is followed', () => {
    show();
    const menu = document.querySelector('details.hf-menu') as HTMLDetailsElement;
    menu.open = true;
    fireEvent.click(within(menu).getAllByRole('link', { hidden: true })[0]);
    expect(menu.open).toBe(false);
  });

  it('closes the phone menu on Escape', () => {
    show();
    const menu = document.querySelector('details.hf-menu') as HTMLDetailsElement;
    menu.open = true;
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(menu.open).toBe(false);
  });

  it('has its backing until it is told the page is at the very top', () => {
    let report: (entries: Partial<IntersectionObserverEntry>[]) => void = () => {};
    const observed: Element[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    // The page owns the mark and puts it inside main, so nothing at its top level is outside a landmark.
    function WithMark() {
      const top = useRef<HTMLSpanElement>(null);
      return (
        <MemoryRouter>
          <HomeHeader top={top} />
          <span ref={top} data-testid="mark" />
        </MemoryRouter>
      );
    }
    render(<WithMark />);
    const header = screen.getByRole('banner');
    expect(header).not.toHaveAttribute('data-at-top');
    expect(observed).toEqual([screen.getByTestId('mark')]);

    report([{ isIntersecting: true }]);
    expect(header).toHaveAttribute('data-at-top');
    report([{ isIntersecting: false }]);
    expect(header).not.toHaveAttribute('data-at-top');
  });

  it('renders the header and nothing beside it, and keeps its backing when given no mark', () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    const { container } = show();
    expect([...container.children].map((el) => el.tagName)).toEqual(['HEADER']);
    expect(observed).toEqual([]);
    expect(screen.getByRole('banner')).not.toHaveAttribute('data-at-top');
  });

  it('still renders where IntersectionObserver does not exist', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    show();
    expect(screen.getByRole('banner')).not.toHaveAttribute('data-at-top');
  });
});
