import { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { render } from '@testing-library/react';
import { useTopShiftGuard } from './useTopShiftGuard';

/** jsdom has no layout: the page root's distance from the top is whatever the test says it is. */
let offsetTop = 0;
let resized: () => void = () => {};
let observed: Element[] = [];
let disconnected = 0;
let scrollBy: MockInstance;

function Page() {
  const root = useRef<HTMLDivElement>(null);
  useTopShiftGuard(root);
  return (
    <div data-testid="shell">
      <div data-testid="strip" />
      <div ref={root} data-testid="root" />
    </div>
  );
}

const show = () => {
  const view = render(<Page />);
  const root = view.getByTestId('root');
  Object.defineProperty(root, 'offsetTop', { get: () => offsetTop });
  return view;
};

beforeEach(() => {
  offsetTop = 0;
  observed = [];
  disconnected = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {
        disconnected += 1;
      }
    },
  );
  scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
});

const scrolledTo = (y: number) => Object.defineProperty(window, 'scrollY', { configurable: true, value: y });

describe('useTopShiftGuard', () => {
  it('watches what sits above the page root, and what holds it', () => {
    const view = show();
    expect(observed).toContain(view.getByTestId('strip'));
    expect(observed).toContain(view.getByTestId('shell'));
    expect(observed).toContain(document.body);
    expect(observed).not.toContain(view.getByTestId('root'));
  });

  it('moves the scroll position by as much as a late strip pushed the page down', () => {
    show();
    scrolledTo(600);
    offsetTop = 44;
    resized();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenCalledWith(0, 44);
  });

  it('moves it back when the strip goes away', () => {
    show();
    scrolledTo(600);
    offsetTop = 44;
    resized();
    offsetTop = 0;
    resized();
    expect(scrollBy).toHaveBeenLastCalledWith(0, -44);
  });

  it('leaves the scroll position alone while the page is at the very top', () => {
    show();
    offsetTop = 44;
    resized();
    expect(scrollBy).not.toHaveBeenCalled();
    // The strip that arrived at the top is not corrected for later.
    scrolledTo(600);
    resized();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('does nothing when something resized and the page did not move', () => {
    show();
    scrolledTo(600);
    resized();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  describe('taking the place of a page the server sent, which the visitor has already scrolled', () => {
    /** How the visitor came to the document, as the browser reports it. */
    const cameBy = (type: string) => vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as unknown as PerformanceEntry]);

    function Replacing() {
      const root = useRef<HTMLDivElement>(null);
      useTopShiftGuard(root, '[data-sent]');
      return <div ref={root} data-testid="root" />;
    }
    let sent: HTMLElement;

    beforeEach(() => {
      // The page the server sent started at the very top; the one drawn in its place starts
      // wherever the test says, under a strip the script has put above it.
      sent = document.body.appendChild(document.createElement('div'));
      sent.setAttribute('data-sent', '');
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
        return this.dataset.testid === 'root' ? offsetTop : 0;
      });
    });
    afterEach(() => sent.remove());

    it('scrolls by the height of a strip the script drew above it, once', () => {
      cameBy('navigate');
      scrolledTo(600);
      offsetTop = 61;
      render(<Replacing />);
      expect(scrollBy.mock.calls).toEqual([[0, 61]]);
      // The strip is counted from here on, not corrected for a second time.
      resized();
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });

    it('leaves a visitor at the very top where they are', () => {
      cameBy('navigate');
      offsetTop = 61;
      render(<Replacing />);
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('leaves alone a visitor the browser put back after a reload or Back: their place was kept with the strip showing', () => {
      scrolledTo(600);
      offsetTop = 61;
      for (const type of ['reload', 'back_forward']) {
        cameBy(type);
        render(<Replacing />).unmount();
      }
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('does nothing when the page it draws starts where the server’s did', () => {
      cameBy('navigate');
      scrolledTo(600);
      render(<Replacing />);
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('does nothing when no page from the server is there', () => {
      cameBy('navigate');
      sent.remove();
      scrolledTo(600);
      offsetTop = 61;
      render(<Replacing />);
      expect(scrollBy).not.toHaveBeenCalled();
    });

    // Seen in WebKit at 1440x860 and 390x800: a reader within the film section's height of the
    // page's foot was, as the page was swapped, moved up to exactly that far from the foot.
    describe('when the browser moves the reader as the page is swapped', () => {
      /** The reader is at `before` while this page is rendered, and at `after` once it is in the document. */
      const swapMoves = (before: number, after: number) => {
        let reads = 0;
        Object.defineProperty(window, 'scrollY', { configurable: true, get: () => (reads++ === 0 ? before : after) });
      };
      let scrollTo: MockInstance;
      beforeEach(() => {
        scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      });

      it('puts them back where they were, after a reload as well as on a first visit', () => {
        for (const type of ['reload', 'back_forward', 'navigate']) {
          cameBy(type);
          swapMoves(11149, 8619);
          render(<Replacing />).unmount();
        }
        expect(scrollTo.mock.calls).toEqual([
          [0, 11149],
          [0, 11149],
          [0, 11149],
        ]);
        expect(scrollBy).not.toHaveBeenCalled();
      });

      it('still allows for a strip the script drew above the page', () => {
        cameBy('navigate');
        swapMoves(11149, 8619);
        offsetTop = 61;
        render(<Replacing />);
        expect(scrollTo.mock.calls).toEqual([[0, 11149]]);
        expect(scrollBy.mock.calls).toEqual([[0, 61]]);
      });

      it('does not scroll a page the swap left where it was', () => {
        cameBy('reload');
        scrolledTo(600);
        render(<Replacing />);
        expect(scrollTo).not.toHaveBeenCalled();
      });

      it('does nothing when no page from the server is there', () => {
        cameBy('reload');
        sent.remove();
        swapMoves(11149, 8619);
        render(<Replacing />);
        expect(scrollTo).not.toHaveBeenCalled();
      });
    });
  });

  // The stylesheet reads this mark: on a short screen the page's own offer strip steps aside
  // while another strip stands above the page (home.css).
  it('marks the page while something stands above it, and takes the mark off when it is gone', () => {
    const view = show();
    const root = view.getByTestId('root');
    expect(root).not.toHaveAttribute('data-strip-above');
    offsetTop = 44;
    resized();
    expect(root).toHaveAttribute('data-strip-above', '');
    offsetTop = 0;
    resized();
    expect(root).not.toHaveAttribute('data-strip-above');
  });

  it('marks a page that is drawn under a strip from the start, before its first frame', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === 'root' ? 61 : 0;
    });
    let marked: boolean | null = null;
    function Looks() {
      useLayoutEffect(() => {
        marked = document.querySelector('[data-testid="root"]')!.hasAttribute('data-strip-above');
      }, []);
      return null;
    }
    render(
      <>
        <Page />
        <Looks />
      </>,
    );
    expect(marked, 'marked by the time layout effects have run').toBe(true);
  });

  it('stops watching when the page goes away', () => {
    const view = show();
    view.unmount();
    expect(disconnected).toBe(1);
  });

  it('does nothing in a browser without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    expect(() => show()).not.toThrow();
    expect(observed).toEqual([]);
  });
});
