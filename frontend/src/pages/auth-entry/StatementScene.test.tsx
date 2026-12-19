import { readFileSync } from 'node:fs';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import { StatementScene } from './StatementScene';

const MOUSE = '(hover: hover) and (pointer: fine)';
const REDUCED = '(prefers-reduced-motion: reduce)';

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
  vi.unstubAllGlobals();
});

/** Stands in for the browser telling the scene that it is on screen. */
function stubObserver() {
  let seen: (() => void) | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      seen = () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    observe() {}
    disconnect = disconnect;
  });
  return { comeIntoView: () => act(() => seen?.()), disconnect };
}

const scene = (container: HTMLElement) => container.querySelector('.statement-scene') as HTMLElement;
const tilt = (container: HTMLElement) => container.querySelector('.statement-tilt') as HTMLElement;

describe('StatementScene', () => {
  it('is labelled a sample, and is a picture screen readers skip and nobody can press', () => {
    const { container } = render(<StatementScene />);
    expect(screen.getByText('Sample statement').closest('[aria-hidden="true"]')).toBe(scene(container));
    expect(container.querySelector('a, button, input, [tabindex]')).toBeNull();
  });

  it('gives each lifted payment its category', () => {
    const { container } = render(<StatementScene />);
    const lifted = [...container.querySelectorAll('.statement-slip')].map((el) => el.textContent);
    expect(lifted).toEqual([
      'Amazon PayShopping−₹2,450.00',
      'Swiggy BangaloreFood−₹860.00',
      'Electricity billUtilities−₹1,780.00',
      'Netflix subscriptionSubscriptions−₹649.00',
    ]);
  });

  it('holds its motion until it is on screen, then plays it once', () => {
    const { comeIntoView, disconnect } = stubObserver();
    const { container } = render(<StatementScene />);
    expect(scene(container)).toHaveClass('is-waiting');
    comeIntoView();
    expect(scene(container)).not.toHaveClass('is-waiting');
    expect(disconnect).toHaveBeenCalled();
  });

  it('plays straight away in a browser that cannot say what is on screen', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { container } = render(<StatementScene />);
    expect(scene(container)).not.toHaveClass('is-waiting');
  });

  it('follows the mouse', () => {
    restore = mockMatchMedia({ [MOUSE]: true });
    const { container } = render(<StatementScene followsMouse />);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: window.innerWidth, clientY: 0 }));
    expect(tilt(container).style.getPropertyValue('--turn')).toBe('3.5deg');
    expect(tilt(container).style.getPropertyValue('--lean')).toBe('3deg');
  });

  it.each([
    ['on a touch screen', { [MOUSE]: false }],
    ['for someone who asked for less motion', { [MOUSE]: true, [REDUCED]: true }],
  ])('does not follow the pointer %s', (_, media) => {
    restore = mockMatchMedia(media);
    const { container } = render(<StatementScene followsMouse />);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }));
    expect(tilt(container).style.getPropertyValue('--turn')).toBe('');
  });

  it('stops listening when it goes', () => {
    restore = mockMatchMedia({ [MOUSE]: true });
    const removed = vi.spyOn(window, 'removeEventListener');
    render(<StatementScene followsMouse />).unmount();
    expect(removed).toHaveBeenCalledWith('pointermove', expect.any(Function));
  });
});

describe("the scene's styles", () => {
  const css = readFileSync('src/index.css', 'utf8');
  const block = css.slice(css.indexOf('/*  Sign-in page: the 3D sample statement'));

  it('moves by transform only, so nothing fades through weak contrast or shifts the page', () => {
    const frames = [...block.matchAll(/@keyframes (statement-\w+) \{([\s\S]*?\})\s*\}/g)];
    expect(frames.map((f) => f[1])).toEqual(['statement-slide', 'statement-rise', 'statement-tag', 'statement-float']);
    for (const [, , body] of frames) {
      expect([...body.matchAll(/([\w-]+):/g)].map((m) => m[1])).toEqual(['transform']);
    }
  });

  // iPhone Safari fills the areas behind its own bars with the body's colour, not the page's.
  it("gives the browser's bars the same background as the page in both themes", () => {
    expect(css).toMatch(/^body:has\(\.auth-page\) \{ background-color: var\(--color-surface\); \}$/m);
    expect(css).toMatch(/^\.dark body:has\(\.auth-page\) \{ background-color: var\(--color-bg\); \}$/m);
  });

  it('turns every animation off for someone who asked for less motion', () => {
    const reduced = block.slice(block.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.statement-scene *');
    expect(reduced).toContain('animation: none');
    expect(reduced).toContain('transition: none');
  });
});
