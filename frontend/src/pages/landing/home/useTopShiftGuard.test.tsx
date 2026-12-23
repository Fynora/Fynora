import { useRef } from 'react';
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
