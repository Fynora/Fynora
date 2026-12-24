import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
    expect(within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '#features',
      '#ask-fyn',
      '#trust',
      '#pricing',
      '#faq',
    ]);
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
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
    expect(within(menu as HTMLElement).getAllByRole('link', { hidden: true })).toHaveLength(6);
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
