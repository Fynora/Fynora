import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Link, MemoryRouter, Route, Routes, StaticRouter, useNavigate } from 'react-router-dom';
import { billingApi } from '../api/endpoints';
import { HOME_TITLE } from '../lib/siteUrl';
import Landing from './Landing';
import { filmStep, setFilmStep } from './landing/home/filmStep';
import type { MotionState } from './landing/home/motion';
import { motionOff, setMotionOff } from './landing/home/motionChoice';
import { resetBillingOffersCache } from './landing/offers';
import { INTENDED_BILLING_CYCLE_KEY } from './landing/plans';

const show = () =>
  render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>,
  );

beforeEach(() => {
  resetBillingOffersCache();
  vi.spyOn(billingApi, 'offers').mockResolvedValue([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  resetBillingOffersCache();
});

describe('Landing', () => {
  it('has one h1, nine sections in order, and every in-page link resolves', () => {
    show();
    const ids = [...document.querySelectorAll('main > section')].map((s) => s.id);
    // `categories` is no link's target: it is where the film's Skip goes.
    expect(ids).toEqual(['film', 'categories', 'features', 'more-features', 'ask-fyn', 'trust', 'pricing', 'faq', 'final']);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    for (const s of document.querySelectorAll('main > section')) expect(s.querySelectorAll('h2').length).toBeGreaterThan(0);
    const links = [...document.querySelectorAll('a[href^="#"]')];
    expect(links.length).toBeGreaterThan(10);
    for (const a of links)
      expect(document.getElementById(a.getAttribute('href')!.slice(1)), a.getAttribute('href')!).not.toBeNull();
  });

  it('keeps everything outside main in a landmark, with the skip link first', () => {
    show();
    const root = document.querySelector('[data-home-film]')!;
    expect(root).toHaveClass('marketing', 'home-film');
    expect(root.querySelector('a')).toHaveAttribute('href', '#main-content');
    expect(root.querySelector('a')).toHaveTextContent('Skip to content');
    expect([...root.children].map((el) => el.tagName)).toEqual(['A', 'ASIDE', 'HEADER', 'MAIN', 'FOOTER']);
    expect(root.querySelector('main')).toHaveAttribute('id', 'main-content');
  });

  it('has no fixed phone bar and no spacer for one', () => {
    show();
    const root = document.querySelector('[data-home-film]')!;
    // A bar or a spacer would be a second aside, or a second child of this one.
    expect(root.querySelectorAll('aside')).toHaveLength(1);
    // The one aside holds the offer strip and is empty while no offer is live.
    expect(root.querySelector('aside')).toBeEmptyDOMElement();
  });

  it('shows a live offer in the strip above the header', async () => {
    vi.mocked(billingApi.offers).mockResolvedValue([
      {
        planCode: 'PLUS', billingCycle: 'MONTHLY', code: 'SAMPLE2099', label: 'Sample offer',
        firstPeriodPrice: 125, regularPrice: 249, endsAt: '2099-11-07T18:30:00Z',
      },
    ]);
    const { findByTestId } = show();
    const strip = await findByTestId('offer-banner');
    expect(strip.closest('aside')).not.toBeNull();
    expect(strip.closest('main')).toBeNull();
  });

  it('tells the header where the top of the page is', () => {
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
    show();
    const mark = document.querySelector('main > .hf-top-sentinel');
    expect(mark).not.toBeNull();
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(observed).toContain(mark);
    vi.unstubAllGlobals();
  });

  it('says what it is in the head', () => {
    const { unmount } = show();
    expect(document.title).toBe(HOME_TITLE);
    expect(document.querySelector('link[rel="canonical"]')).not.toBeNull();
    expect(document.querySelector('meta[name="robots"][content="noindex"]')).toBeNull();
    unmount();
  });

  it('is complete as static markup: no canvas, nothing hidden', () => {
    const html = renderToStaticMarkup(
      <StaticRouter location="/">
        <Landing />
      </StaticRouter>,
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelector('canvas')).toBeNull();
    // The controls of the film are not part of the plain page.
    expect(doc.querySelector('[role="switch"], [data-foot] button')).toBeNull();
    expect(
      doc.querySelector('[hidden], [style*="display:none"], [style*="opacity:0"], [style*="visibility:hidden"]'),
    ).toBeNull();
    expect(doc.body.textContent).toContain('You kept ₹51,613 of the ₹1,24,812 that came in.');
    // The nine questions are closed, and their answers are in the page all the same.
    expect(doc.querySelectorAll('#faq details')).toHaveLength(9);
    expect(doc.querySelectorAll('#faq details[open]')).toHaveLength(0);
    expect(doc.querySelectorAll('#faq details > p')).toHaveLength(9);
    expect(doc.querySelectorAll('[data-plan]')).toHaveLength(2);
  });

  // The prerendered page is replaced by the running one when the app starts. Seen in WebKit: its
  // scroll anchoring held on to an element of the page being removed and moved the reader 2530px
  // down (browser checks, e2e/home/plain.spec.ts). So the running page arrives marked
  // `data-swap`, for which the stylesheet switches anchoring off, and drops the mark once it is
  // in place. The prerendered page never has the mark: measured in Chromium, switching anchoring
  // off there as well left a reload 28px out, because the browser could no longer hold the
  // reader's place while the fonts arrived.
  it('arrives marked as taking the prerendered page\'s place, and drops the mark once in place', () => {
    const html = renderToStaticMarkup(
      <StaticRouter location="/">
        <Landing />
      </StaticRouter>,
    );
    expect(html).not.toContain('data-swap');

    const container = document.body.appendChild(document.createElement('div'));
    const changes = new MutationObserver(() => {});
    changes.observe(container, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-swap'] });
    const page = (
      <MemoryRouter>
        <Landing />
      </MemoryRouter>
    );
    const { rerender } = render(page, { container });
    const root = container.querySelector('[data-home-film]');
    // One change to the mark, and it is its removal: so the page was put in the document with it.
    const records = changes.takeRecords();
    expect(records).toHaveLength(1);
    expect(records[0].target).toBe(root);
    expect(records[0].oldValue).toBe('');
    expect(root).not.toHaveAttribute('data-swap');

    // A later render does not bring it back.
    rerender(page);
    expect(container.querySelector('[data-home-film]')).toBe(root);
    expect(root).not.toHaveAttribute('data-swap');
    expect(changes.takeRecords()).toHaveLength(0);
    changes.disconnect();
  });

  // The app shell's "Get the app" strip stands above this page, outside it. The browser's own
  // place-keeping does not reach a visitor whose place it lost with the strip, so the page
  // watches how far down it starts and scrolls by whatever that changes by (useTopShiftGuard).
  it('scrolls by as much as a strip above the page opens, for a visitor who has scrolled', () => {
    const watchers: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          watchers.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const scrolled = Object.getOwnPropertyDescriptor(window, 'scrollY');
    try {
      show();
      const root = document.querySelector<HTMLElement>('[data-home-film]')!;
      let top = 0;
      Object.defineProperty(root, 'offsetTop', { get: () => top, configurable: true });
      Object.defineProperty(window, 'scrollY', { value: 600, configurable: true });
      top = 53;
      for (const fire of watchers) fire();
      expect(scrollBy.mock.calls).toEqual([[0, 53]]);
    } finally {
      if (scrolled) Object.defineProperty(window, 'scrollY', scrolled);
      else Reflect.deleteProperty(window, 'scrollY');
      vi.unstubAllGlobals();
    }
  });

  describe('with a fragment in the address', () => {
    // jsdom has no layout and does not implement scrollIntoView, so each case installs its own.
    const proto = Element.prototype as { scrollIntoView?: Element['scrollIntoView'] };
    const original = proto.scrollIntoView;

    afterEach(() => {
      proto.scrollIntoView = original;
      window.location.hash = '';
    });

    function renderAt(hash: string) {
      const scrolled: string[] = [];
      proto.scrollIntoView = function (this: Element) {
        scrolled.push(this.id);
      };
      window.location.hash = hash;
      show();
      return scrolled;
    }

    it('scrolls to the section the fragment names', () => {
      expect(renderAt('#how')).toEqual(['how']);
    });

    it('still answers to the old security address', () => {
      expect(renderAt('#security')).toEqual(['security']);
    });

    it('does nothing without a fragment, or for one that names nothing or is not valid encoding', () => {
      expect(renderAt('')).toEqual([]);
      expect(renderAt('#access_token=abc')).toEqual([]);
      expect(() => renderAt('#%E0%A4%A')).not.toThrow();
    });

    it('does nothing for the retired before-and-after address', () => {
      expect(renderAt('#difference')).toEqual([]);
      expect(document.getElementById('difference')).toBeNull();
    });
  });

  describe('the film', () => {
    // The page asks for the film's code a frame after it is drawn. Each case says what arrives.
    const twoFrames = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const settled = async () => {
      await twoFrames();
      await new Promise((done) => setTimeout(done, 60));
    };

    afterEach(() => {
      vi.doUnmock('./landing/home/motion');
      vi.resetModules();
      // jsdom follows a link to a fragment, as a browser does. No case may leave one behind.
      window.history.replaceState(null, '', window.location.pathname);
    });

    /** A Back button, as the browser's own. */
    function Goes() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => void navigate(-1)}>
          Back
        </button>
      );
    }

    function arrivesWith(yFor: (id: string) => number | null) {
      const stop = vi.fn();
      const start = vi.fn((_root: HTMLElement, _onState: (state: unknown) => void, _env?: { back: boolean }) => ({ stop, yFor }));
      vi.doMock('./landing/home/motion', () => ({ startHomeMotion: start }));
      return { start, stop };
    }

    it('is not asked for until the page has been drawn, then is started on the page root', async () => {
      const { start } = arrivesWith(() => null);
      show();
      expect(start).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(start.mock.calls[0][0]).toBe(document.querySelector('[data-home-film]'));
      expect(start.mock.calls[0][1]).toBeTypeOf('function');
    });

    // The film puts a visitor who comes Back where they left (see motion/index.ts). It has to be
    // told how they came: a link can land at the same height by chance.
    it('is told whether the visitor came with Back or by a link', async () => {
      const { start } = arrivesWith(() => null);
      const page = render(
        <MemoryRouter initialEntries={['/elsewhere']}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/elsewhere" element={<Link to="/">Home</Link>} />
            <Route path="/next" element={<p>Next</p>} />
          </Routes>
          <Link to="/next">Onward</Link>
          <Goes />
        </MemoryRouter>,
      );
      // By a link.
      fireEvent.click(page.getByText('Home'));
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(start.mock.calls[0][2]).toEqual({ back: false });
      // Away, and Back.
      fireEvent.click(page.getByText('Onward'));
      fireEvent.click(page.getByText('Back'));
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      expect(start.mock.calls[1][2]).toEqual({ back: true });
    });

    it('is ended when the page goes', async () => {
      const { start, stop } = arrivesWith(() => null);
      const page = show();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(stop).not.toHaveBeenCalled();
      page.unmount();
      expect(stop).toHaveBeenCalledTimes(1);
    });

    // The film notes where the visitor was as it ends, for when they come back. The app scrolls
    // the next page to its top in a layout effect (ScrollToTop), so the film must end before that.
    it('is ended before the next page is scrolled to its top', async () => {
      const order: string[] = [];
      const stop = vi.fn(() => {
        order.push('film ended');
      });
      const start = vi.fn((_root: HTMLElement, _onState: (state: unknown) => void) => ({ stop, yFor: () => null }));
      vi.doMock('./landing/home/motion', () => ({ startHomeMotion: start }));
      function Scrolls({ to }: { to: string }) {
        useLayoutEffect(() => {
          order.push(`scrolled for ${to}`);
        }, [to]);
        return null;
      }
      const app = (to: string) => (
        <MemoryRouter>
          <Scrolls to={to} />
          {to === 'home' ? <Landing /> : <p>Sign in</p>}
        </MemoryRouter>
      );

      const page = render(app('home'));
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      page.rerender(app('sign-in'));
      expect(order).toEqual(['scrolled for home', 'film ended', 'scrolled for sign-in']);
      expect(stop).toHaveBeenCalledTimes(1);
    });

    it('is never started for a page that went before the code arrived', async () => {
      const { start } = arrivesWith(() => null);
      show().unmount();
      await settled();
      expect(start).not.toHaveBeenCalled();
    });

    it('takes a link to a step of the film to where the film says that step is', async () => {
      const { start } = arrivesWith((id) => (id === 'how' ? 824 : null));
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      show();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));

      const toStep = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.querySelector('a[href="#how"]')!.dispatchEvent(toStep);
      expect(toStep.defaultPrevented).toBe(true);
      expect(scrollTo.mock.calls).toEqual([[{ top: 824 }]]);
      expect(window.location.hash).toBe('#how');
    });

    // A browser that follows a link itself also moves the keyboard to where the link went. The
    // page follows this one, and the link pressed is about to leave the screen with its step.
    it('leaves the keyboard on the heading of the step a link went to, without scrolling to it', async () => {
      const { start } = arrivesWith((id) => (id === 'how' ? 824 : id === 'film' ? 0 : null));
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      show();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));

      const check = document.querySelector<HTMLElement>('#how h2')!;
      const focus = vi.spyOn(check, 'focus');
      fireEvent.click(document.querySelector('a[href="#how"]')!);
      expect(check).toHaveFocus();
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });

      // A link to the film itself is a link to its first step.
      const top = document.createElement('a');
      top.href = '#film';
      document.querySelector('[data-home-film] main')!.append(top);
      fireEvent.click(top);
      expect(document.querySelector('h1')).toHaveFocus();
    });

    it('leaves every other link to the browser', async () => {
      const { start } = arrivesWith((id) => (id === 'how' ? 824 : null));
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      show();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));

      // A section the film does not hold, a click meant for a new tab, and a link out of the page.
      const elsewhere = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.querySelector('a[href="#pricing"]')!.dispatchEvent(elsewhere);
      const newTab = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
      document.querySelector('a[href="#how"]')!.dispatchEvent(newTab);
      const middle = new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 });
      document.querySelector('a[href="#how"]')!.dispatchEvent(middle);
      expect([elsewhere.defaultPrevented, newTab.defaultPrevented, middle.defaultPrevented]).toEqual([false, false, false]);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('leaves links to the browser before the code arrives', () => {
      arrivesWith(() => 824);
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      show();
      const early = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.querySelector('a[href="#how"]')!.dispatchEvent(early);
      expect(early.defaultPrevented).toBe(false);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    describe('the motion switch and Skip', () => {
      type Tell = (state: MotionState) => void;
      const switches = () => [...document.querySelectorAll<HTMLElement>('[role="switch"]')];
      const skip = () => document.querySelector<HTMLElement>('[data-foot] .hf-skip-part');

      afterEach(() => setMotionOff(false));

      async function shown(): Promise<Tell> {
        const { start } = arrivesWith(() => null);
        show();
        await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
        return start.mock.calls[0][1] as Tell;
      }

      it('are not on the page until the film has said it can run', async () => {
        const tell = await shown();
        const slots = () => ({
          bar: document.querySelector('.hf-header-bar > .hf-header-controls')?.childElementCount,
          menu: document.querySelector('.hf-menu-controls'),
        });
        expect(switches()).toHaveLength(0);
        expect(skip()).toBeNull();
        // The bar keeps the switch's place from the start, empty, so that its links do not move
        // when the switch arrives a moment after the page is drawn. The menu has no empty row.
        expect(slots()).toEqual({ bar: 0, menu: null });

        act(() => tell({ film: false, canRun: false, reason: 'no-fit', step: 0 }));
        expect(switches()).toHaveLength(0);
        expect(skip()).toBeNull();
        expect(slots()).toEqual({ bar: 0, menu: null });
      });

      it('come with the film: the switch in the bar and in the menu, Skip at the foot of the film', async () => {
        const tell = await shown();
        act(() => tell({ film: true, canRun: true, reason: null, step: 0 }));
        expect(switches().map((s) => s.textContent)).toEqual(['Motion on', 'Motion on']);
        expect(switches()[0].closest('.hf-header-controls')).not.toBeNull();
        expect(switches()[1].closest('.hf-menu-controls')).not.toBeNull();
        expect(skip()).toHaveAccessibleName('Skip this part');
        // Skip is the last control of the film, and goes to the section after it.
        const controls = [...document.querySelectorAll('#film :is(a[href], button)')];
        expect(controls[controls.length - 1]).toBe(skip());
        expect(document.getElementById('film')!.nextElementSibling).toHaveAttribute('id', 'categories');
      });

      it('leave Skip out, and keep the switch, while the film is off but could run', async () => {
        const tell = await shown();
        act(() => tell({ film: true, canRun: true, reason: null, step: 0 }));
        act(() => tell({ film: false, canRun: true, reason: 'motion-off', step: 0 }));
        expect(switches().map((s) => s.textContent)).toEqual(['Motion off', 'Motion off']);
        expect(skip()).toBeNull();
        // A visitor who arrived part-way down has switched nothing off.
        act(() => tell({ film: false, canRun: true, reason: 'scrolled', step: 0 }));
        expect(switches().map((s) => s.textContent)).toEqual(['Motion on', 'Motion on']);
        expect(skip()).toBeNull();
      });

      it('keep a press of the switch as the visitor’s choice', async () => {
        const tell = await shown();
        act(() => tell({ film: true, canRun: true, reason: null, step: 0 }));
        fireEvent.click(switches()[0]);
        expect(motionOff()).toBe(true);
        act(() => tell({ film: false, canRun: true, reason: 'motion-off', step: 0 }));
        fireEvent.click(switches()[0]);
        expect(motionOff()).toBe(false);
      });
    });

    describe('the rail', () => {
      type Tell = (state: MotionState) => void;
      const steps = () => [...document.querySelectorAll<HTMLElement>('[data-rail]')];
      const current = () => steps().map((step) => step.getAttribute('aria-current'));

      afterEach(() => act(() => setFilmStep(0)));

      /** The page with a film that says where each step is: 100px down, and 1000px a step. */
      async function shown(yForStep: (step: number) => number | null = (step) => 100 + step * 1000): Promise<Tell> {
        const stop = vi.fn();
        const start = vi.fn((_root: HTMLElement, _onState: (state: unknown) => void) => ({ stop, yFor: () => null, yForStep }));
        vi.doMock('./landing/home/motion', () => ({ startHomeMotion: start }));
        show();
        await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
        return start.mock.calls[0][1] as Tell;
      }

      it('comes with the film and goes with it', async () => {
        const tell = await shown();
        expect(steps()).toHaveLength(0);
        act(() => tell({ film: true, canRun: true, reason: null, step: 0 }));
        expect(steps().map((step) => step.textContent)).toEqual(['Upload', 'Check', 'Sort', 'See']);
        act(() => tell({ film: false, canRun: true, reason: 'motion-off', step: 0 }));
        expect(steps()).toHaveLength(0);
      });

      it('marks the step the film says it is at, from the first moment and at every change', async () => {
        const tell = await shown();
        // A film switched on part-way through starts at that step.
        act(() => tell({ film: true, canRun: true, reason: null, step: 2 }));
        expect(current()).toEqual([null, null, 'step', null]);
        // A change of step alone.
        act(() => tell({ film: true, canRun: true, reason: null, step: 3 }));
        expect(current()).toEqual([null, null, null, 'step']);
        act(() => tell({ film: true, canRun: true, reason: null, step: 1 }));
        expect(current()).toEqual([null, 'step', null, null]);
      });

      it('forgets the step when the film goes, and when the page goes', async () => {
        const tell = await shown();
        act(() => tell({ film: true, canRun: true, reason: null, step: 3 }));
        expect(filmStep()).toBe(3);
        act(() => tell({ film: false, canRun: true, reason: 'motion-off', step: 0 }));
        expect(filmStep()).toBe(0);
        act(() => tell({ film: true, canRun: true, reason: null, step: 2 }));
        expect(filmStep()).toBe(2);
        cleanup();
        expect(filmStep()).toBe(0);
      });

      it('takes a press on a step to where the film says that step is, and leaves the address alone', async () => {
        const tell = await shown();
        const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        act(() => tell({ film: true, canRun: true, reason: null, step: 0 }));
        const address = window.location.href;
        fireEvent.click(steps()[2]);
        fireEvent.click(steps()[3]);
        fireEvent.click(steps()[1]);
        expect(scrollTo.mock.calls).toEqual([[{ top: 2100 }], [{ top: 3100 }], [{ top: 1100 }]]);
        expect(window.location.href).toBe(address);
        // The pressed button is still on the screen at its step, so the keyboard is left with it.
        expect(document.querySelector('h1')).not.toHaveFocus();
      });

      // At the first step the rail is not on the screen: a button left with the keyboard's focus
      // would be a hidden one. The headline is what that step shows.
      it('puts the keyboard on the headline after a press on Upload, without scrolling to it', async () => {
        const tell = await shown();
        const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        act(() => tell({ film: true, canRun: true, reason: null, step: 2 }));
        const headline = document.querySelector('h1')!;
        const focus = vi.spyOn(headline, 'focus');
        steps()[0].focus();
        fireEvent.click(steps()[0]);
        expect(scrollTo.mock.calls).toEqual([[{ top: 100 }]]);
        expect(headline).toHaveFocus();
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      });

      it('does nothing on a press the film has no place for', async () => {
        const tell = await shown(() => null);
        const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        act(() => tell({ film: true, canRun: true, reason: null, step: 2 }));
        fireEvent.click(steps()[0]);
        expect(scrollTo).not.toHaveBeenCalled();
        expect(document.querySelector('h1')).not.toHaveFocus();
      });
    });

    it.each([
      ['cannot be loaded', () => { throw new Error('gone'); }],
      ['fails as it starts', () => ({ startHomeMotion: () => { throw new Error('broken'); } })],
    ])('stays the plain page, quietly, when the code %s', async (_what, factory) => {
      vi.doMock('./landing/home/motion', factory);
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        show();
        await settled();
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
      const root = document.querySelector('[data-home-film]')!;
      expect(root.hasAttribute('data-film')).toBe(false);
      expect(document.querySelectorAll('h1')).toHaveLength(1);
      expect(document.querySelectorAll('main > section')).toHaveLength(9);
    });
  });

  it('writes nothing to storage and sets nothing on html or body by rendering', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const before = [document.documentElement.className, document.body.className, document.cookie];
    show();
    expect(set.mock.calls.filter(([k]) => k !== INTENDED_BILLING_CYCLE_KEY)).toEqual([]);
    expect([document.documentElement.className, document.body.className, document.cookie]).toEqual(before);
    expect(document.documentElement.getAttribute('style')).toBeNull();
    expect(document.body.getAttribute('style')).toBeNull();
  });
});
