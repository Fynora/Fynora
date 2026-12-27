import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EndingSection } from '../EndingSection';
import { RemembersSection } from '../RemembersSection';
import { layoutMode } from './mode';
import { createSections, endingPose, monthsPose } from './sections';

describe('monthsPose', () => {
  it('starts with the cards where they stand and no category filled in', () => {
    const pose = monthsPose(0, 900, 6);
    expect(pose.x).toBe(0);
    expect(pose.flip).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('ends one whole pan along, with every category filled in', () => {
    const pose = monthsPose(1, 900, 6);
    expect(pose.x).toBe(-900);
    expect(pose.flip).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('never slides back and never empties a category as the pin goes on', () => {
    let before = monthsPose(0, 900, 6);
    for (let step = 1; step <= 400; step += 1) {
      const now = monthsPose(step / 400, 900, 6);
      expect(now.x).toBeLessThanOrEqual(before.x);
      now.flip.forEach((filled, j) => expect(filled).toBeGreaterThanOrEqual(before.flip[j]));
      before = now;
    }
  });

  it('fills the categories in one after another, each half-way at its own point of the pin', () => {
    for (let j = 0; j < 6; j += 1) expect(monthsPose(0.1 + j * 0.15, 900, 6).flip[j]).toBeCloseTo(0.5, 6);
    // One is done before the one after the next has begun.
    const pose = monthsPose(0.25, 900, 6);
    expect(pose.flip[0]).toBe(1);
    expect(pose.flip[2]).toBe(0);
  });

  it('holds the cards still while the first category is filled in, and while the last is', () => {
    expect(monthsPose(0.14, 900, 6).x).toBe(0);
    expect(monthsPose(0.86, 900, 6).x).toBe(-900);
  });

  it('has nowhere to slide when the cards already fit, and gives the end for what is not a number', () => {
    expect(monthsPose(0.5, 0, 6).x).toBe(0);
    expect(monthsPose(0.5, -40, 6).x).toBe(0);
    expect(monthsPose(0.5, Number.NaN, 6).x).toBe(0);
    expect(monthsPose(Number.NaN, 900, 6)).toEqual(monthsPose(1, 900, 6));
    expect(monthsPose(0.5, 900, 0).flip).toEqual([]);
  });
});

describe('endingPose', () => {
  it('keeps the paper shut for the first fifth of the pin, and has it whole for the last', () => {
    expect(endingPose(0).circle).toBe(0);
    expect(endingPose(0.2).circle).toBe(0);
    expect(endingPose(0.8).circle).toBe(1);
    expect(endingPose(1).circle).toBe(1);
  });

  it('opens the circle without ever closing it, and brings the words up to size with it', () => {
    expect(endingPose(0).scale).toBe(0.7);
    expect(endingPose(1).scale).toBe(1);
    let before = endingPose(0);
    for (let step = 1; step <= 200; step += 1) {
      const now = endingPose(step / 200);
      expect(now.circle).toBeGreaterThanOrEqual(before.circle);
      expect(now.scale).toBeGreaterThanOrEqual(before.scale);
      before = now;
    }
  });

  it('gives the end for what is not a number', () => {
    expect(endingPose(Number.NaN)).toEqual({ circle: 1, scale: 1 });
  });
});

describe('createSections: the pinned months and the ending', () => {
  const H = 800;
  const W = 1440;
  /** How tall the pinned ending is: 2.3 screens, in whole pixels. */
  const LONG = 1840;
  const WIDE = layoutMode(W, H);
  type Size = number | (() => number);

  const one = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const root = () => one('[data-home-film]');
  const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: W, width: W, height, x: 0, y: top, toJSON: () => ({}) });
  const place = (el: Element, top: number, height = 80) => vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(box(top, height));
  const frame = (t: number, y = 0) => ({ y, dt: 16, t });
  /** The test browser lays nothing out: each size the movement code reads is given by hand. */
  const sized = (el: Element, sizes: Record<string, Size>) => {
    for (const [name, size] of Object.entries(sizes)) Object.defineProperty(el, name, { configurable: true, get: typeof size === 'function' ? size : () => size });
  };
  const fit = () => one('#features').getAttribute('data-fit');
  let watched: Set<Element>;

  const drawn = (film: boolean) => (
    <MemoryRouter>
      <div data-home-film="" className="home-film" data-film="on">
        <RemembersSection film={film} />
        <EndingSection />
      </div>
    </MemoryRouter>
  );

  /** Gives back a way to draw the page again, with or without what only the film has (Skip). */
  function show({ pin = H, head = 200, track = 400, long = 3000, words = 400, film = true }: { pin?: Size; head?: Size; track?: Size; long?: Size; words?: Size; film?: boolean } = {}) {
    const { rerender } = render(drawn(film));
    sized(one('#features .hf-pin'), { clientHeight: pin, clientWidth: W });
    sized(one('#features .hf-pin > .hf-wrap'), { offsetHeight: head });
    sized(one('[data-months]'), { offsetHeight: track, scrollWidth: long });
    sized(one('[data-flood]'), { clientHeight: H, clientWidth: W });
    sized(one('[data-flood] > .hf-wrap'), { offsetHeight: words });
    return (again: boolean) => rerender(drawn(again));
  }

  beforeEach(() => {
    watched = new Set();
    vi.stubGlobal('innerHeight', H);
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe(el: Element) {
          watched.add(el);
        }
        unobserve(el: Element) {
          watched.delete(el);
        }
        disconnect() {
          watched.clear();
        }
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('pins the months when the heading and the cards fit on one screen', () => {
    show();
    const sections = createSections(root(), WIDE);
    expect(one('#features')).toHaveAttribute('data-pinned', '');
    expect(one('#features')).not.toHaveAttribute('data-fit');
    expect(one('[data-months]').style.getPropertyValue('--hf-months-k')).toBe('1');
    sections.stop();
  });

  it('slides the cards and fills their categories in as the pin goes by', () => {
    show();
    const sections = createSections(root(), WIDE);
    const track = one('[data-months]');
    const cards = () => all('[data-month]');
    const part = place(one('#features'), 0, H * 3);
    sections.frame(frame(16));
    expect(track.style.getPropertyValue('--hf-months-x')).toBe('0px');
    expect(track.style.getPropertyValue('--hf-months-in')).toBe('1');
    expect(cards().map((card) => card.hasAttribute('data-off'))).toEqual([true, true, true, true, true, true]);
    expect(cards().map((card) => card.style.getPropertyValue('--hf-flip'))).toEqual(['0', '0', '0', '0', '0', '0']);

    // Half-way: half the pan (3000px of cards on a 1440px screen), and three categories in.
    part.mockReturnValue(box(-H, H * 3));
    sections.frame(frame(32));
    expect(track.style.getPropertyValue('--hf-months-x')).toBe('-780px');
    expect(cards().map((card) => card.hasAttribute('data-off'))).toEqual([false, false, false, true, true, true]);

    part.mockReturnValue(box(-2 * H, H * 3));
    sections.frame(frame(48));
    expect(track.style.getPropertyValue('--hf-months-x')).toBe('-1560px');
    expect(cards().some((card) => card.hasAttribute('data-off'))).toBe(false);
    expect(cards().map((card) => card.style.getPropertyValue('--hf-flip'))).toEqual(['1', '1', '1', '1', '1', '1']);
    sections.stop();
  });

  it('brings the cards up as the months come onto the screen, and leaves them alone below it', () => {
    show();
    const sections = createSections(root(), WIDE);
    const track = one('[data-months]');
    const part = place(one('#features'), H, H * 3);
    sections.frame(frame(16));
    expect(track.style.getPropertyValue('--hf-months-in')).toBe('');
    part.mockReturnValue(box(H * 0.5, H * 3));
    sections.frame(frame(32));
    const coming = Number(track.style.getPropertyValue('--hf-months-in'));
    expect(coming).toBeGreaterThan(0);
    expect(coming).toBeLessThan(1);
    sections.stop();
  });

  // A link to the section after the months stops with the last 90px of the pin still on the
  // screen, under the header, and Skip stands in that strip.
  it('takes Skip away once the pin has let go of the months, and brings it back inside the pin', () => {
    show();
    const sections = createSections(root(), WIDE);
    const skip = one('#features .hf-skip-part');
    const part = place(one('#features'), H, H * 3);
    sections.frame(frame(16));
    expect(skip, 'below the screen').not.toHaveAttribute('data-away');
    for (const top of [0, -H, -2 * H]) {
      part.mockReturnValue(box(top, H * 3));
      sections.frame(frame(32));
      expect(skip, `pinned, ${-top}px in`).not.toHaveAttribute('data-away');
    }
    // Where a link to the next section stops, then all the way off the top of the screen.
    for (const bottom of [H - 2, 90, 0, -400]) {
      part.mockReturnValue(box(bottom - H * 3, H * 3));
      sections.frame(frame(48));
      expect(skip, `the months end ${bottom}px down the screen`).toHaveAttribute('data-away', '');
    }
    part.mockReturnValue(box(-H, H * 3));
    sections.frame(frame(64));
    expect(skip, 'back inside the pin').not.toHaveAttribute('data-away');

    part.mockReturnValue(box(90 - H * 3, H * 3));
    sections.frame(frame(80));
    sections.stop();
    expect(skip, 'stopped').not.toHaveAttribute('data-away');
  });

  // The page draws Skip only once the movement code has said the film is on, which is after it
  // has started: the button is not there to be found at the start.
  it('takes away a Skip that was drawn after it started', () => {
    const draw = show({ film: false });
    const sections = createSections(root(), WIDE);
    expect(document.querySelector('#features .hf-skip-part')).toBeNull();
    const part = place(one('#features'), -H, H * 3);
    sections.frame(frame(16));
    draw(true);
    const skip = one('#features .hf-skip-part');
    sections.frame(frame(32));
    expect(skip).not.toHaveAttribute('data-away');
    part.mockReturnValue(box(90 - H * 3, H * 3));
    sections.frame(frame(48));
    expect(skip).toHaveAttribute('data-away', '');
    sections.stop();
    expect(skip).not.toHaveAttribute('data-away');
  });

  it('lays the months flat where they would have to shrink below 84 hundredths', () => {
    show({ track: 800 });
    const sections = createSections(root(), WIDE);
    expect(one('#features')).not.toHaveAttribute('data-pinned');
    expect(one('#features')).not.toHaveAttribute('data-fit');
    place(one('#features'), -100, 900);
    sections.frame(frame(16));
    expect(one('[data-months]')).not.toHaveAttribute('style');
    expect(all('[data-month]').some((card) => card.hasAttribute('data-off') || card.hasAttribute('style'))).toBe(false);
    sections.stop();
  });

  it('shrinks the cards a little where that is all it takes, and pans what is left of them', () => {
    show({ track: 660 });
    const sections = createSections(root(), WIDE);
    const track = one('[data-months]');
    expect(one('#features')).toHaveAttribute('data-pinned', '');
    expect(track.style.getPropertyValue('--hf-months-k')).toBe('0.9091');
    expect(track.style.getPropertyValue('--hf-months-h')).toBe('660px');
    place(one('#features'), -2 * H, H * 3);
    sections.frame(frame(16));
    expect(track.style.getPropertyValue('--hf-months-x')).toBe('-1287.3px');
    sections.stop();
  });

  it('has each card give up a line, then the sentence step aside, before anything shrinks', () => {
    show({ pin: 700, track: () => (fit() ? 480 : 520) });
    const first = createSections(root(), WIDE);
    expect(one('#features')).toHaveAttribute('data-fit', '1');
    expect(one('[data-months]').style.getPropertyValue('--hf-months-k')).toBe('1');
    first.stop();
    expect(one('#features')).not.toHaveAttribute('data-fit');
    cleanup();

    show({ pin: 700, head: () => (fit() === '2' ? 120 : 200), track: () => (fit() ? 510 : 520) });
    const second = createSections(root(), WIDE);
    expect(one('#features')).toHaveAttribute('data-fit', '2');
    expect(one('[data-months]').style.getPropertyValue('--hf-months-k')).toBe('1');
    second.stop();
  });

  it('fits the months again when the screen changes, and takes its marks off where they go flat', () => {
    let track = 400;
    show({ track: () => track });
    const sections = createSections(root(), WIDE);
    const part = place(one('#features'), -H, H * 3);
    sections.frame(frame(16));
    expect(all('[data-month][data-off]')).toHaveLength(3);
    part.mockReturnValue(box(90 - H * 3, H * 3));
    sections.frame(frame(24));
    expect(one('#features .hf-skip-part')).toHaveAttribute('data-away', '');

    track = 900;
    sections.resize();
    expect(one('#features')).not.toHaveAttribute('data-pinned');
    expect(one('#features .hf-skip-part')).not.toHaveAttribute('data-away');
    expect(one('[data-months]')).not.toHaveAttribute('style');
    expect(all('[data-month]').some((card) => card.hasAttribute('data-off') || card.hasAttribute('style'))).toBe(false);
    sections.frame(frame(32));
    expect(one('[data-months]')).not.toHaveAttribute('style');

    track = 400;
    sections.resize();
    expect(one('#features')).toHaveAttribute('data-pinned', '');
    sections.stop();
  });

  it('pins the ending and opens the paper from a circle as its pin goes by', () => {
    show();
    const sections = createSections(root(), WIDE);
    const flood = one('[data-flood]');
    const words = one('[data-flood] > .hf-wrap');
    expect(one('#final')).toHaveAttribute('data-pinned', '');
    expect(words.style.getPropertyValue('--hf-end-fit')).toBe('1');

    const part = place(one('#final'), H * 0.5, LONG);
    sections.frame(frame(16));
    expect(flood.style.getPropertyValue('--hf-flood-clip')).toBe('circle(0px at 50% 46%)');
    expect(words.style.getPropertyValue('--hf-end-k')).toBe('0.7');

    part.mockReturnValue(box(-H * 0.65, LONG));
    sections.frame(frame(32));
    const half = Math.round(Math.hypot(W, H) * 0.62 * 0.5 * 10) / 10;
    expect(flood.style.getPropertyValue('--hf-flood-clip')).toBe(`circle(${half}px at 50% 46%)`);
    expect(words.style.getPropertyValue('--hf-end-k')).toBe('0.85');

    part.mockReturnValue(box(-H * 1.3, LONG));
    sections.frame(frame(48));
    expect(flood.style.getPropertyValue('--hf-flood-clip')).toBe('none');
    expect(words.style.getPropertyValue('--hf-end-k')).toBe('1');
    sections.stop();
  });

  // The background canvas is not drawn under paper that hides all of it (index.ts).
  it('says when the paper covers the whole screen, and only then', () => {
    show();
    const sections = createSections(root(), WIDE);
    expect(sections.covered()).toBe(false);

    // Below the screen, coming onto it, and half open: the dark page is still to be seen.
    const part = place(one('#final'), H * 2, LONG);
    sections.frame(frame(16));
    expect(sections.covered()).toBe(false);
    part.mockReturnValue(box(H * 0.5, LONG));
    sections.frame(frame(32));
    expect(sections.covered()).toBe(false);
    part.mockReturnValue(box(-H * 0.65, LONG));
    sections.frame(frame(48));
    expect(sections.covered()).toBe(false);

    // Whole, once the circle is: over the last fifth of the pin.
    part.mockReturnValue(box(-H * 1.1, LONG));
    sections.frame(frame(64));
    expect(sections.covered()).toBe(true);
    part.mockReturnValue(box(-H * 1.3, LONG));
    sections.frame(frame(80));
    expect(sections.covered()).toBe(true);

    // The paper leaves by the top of the screen: the footer under it is on the dark page.
    part.mockReturnValue(box(-H * 1.3 - 1, LONG));
    sections.frame(frame(96));
    expect(sections.covered()).toBe(false);
    part.mockReturnValue(box(-H * 1.3, LONG));
    sections.frame(frame(112));
    expect(sections.covered()).toBe(true);
    // Gone from the screen altogether.
    part.mockReturnValue(box(-H * 3, LONG));
    sections.frame(frame(128));
    expect(sections.covered()).toBe(false);

    part.mockReturnValue(box(-H * 1.3, LONG));
    sections.frame(frame(144));
    expect(sections.covered()).toBe(true);
    // Not known again until the next frame, once the screen has changed.
    sections.resize();
    expect(sections.covered()).toBe(false);
    sections.frame(frame(160));
    expect(sections.covered()).toBe(true);
    sections.stop();
    expect(sections.covered()).toBe(false);
  });

  it('does not call paper shorter than the screen a cover: a phone whose address bar has gone', () => {
    show();
    // The paper is as tall as the screen with the bar showing; the screen is now taller.
    sized(one('[data-flood]'), { clientHeight: H - 60, clientWidth: W });
    const sections = createSections(root(), WIDE);
    expect(one('#final')).toHaveAttribute('data-pinned', '');
    place(one('#final'), -H * 1.2, LONG);
    sections.frame(frame(16));
    expect(one('[data-flood]').style.getPropertyValue('--hf-flood-clip')).toBe('none');
    expect(sections.covered()).toBe(false);
    sections.stop();
  });

  it('never calls an ending that is not pinned a cover', () => {
    show({ words: 1300 });
    const sections = createSections(root(), WIDE);
    place(one('#final'), -50, 2000);
    sections.frame(frame(16));
    expect(sections.covered()).toBe(false);
    sections.stop();
  });

  // The dots close into a rupee sign as the ending comes (index.ts hands this on to dust.ts).
  it('says how near the pinned ending is: paper heights under the top, then how far through its pin', () => {
    show();
    const sections = createSections(root(), WIDE);
    // Not known before the first frame.
    expect(sections.ending()).toBe(Number.NEGATIVE_INFINITY);

    const part = place(one('#final'), H * 2, LONG);
    sections.frame(frame(16));
    expect(sections.ending()).toBe(-2);
    part.mockReturnValue(box(H * 0.5, LONG));
    sections.frame(frame(32));
    expect(sections.ending()).toBe(-0.5);
    part.mockReturnValue(box(0, LONG));
    sections.frame(frame(48));
    expect(sections.ending()).toBe(0);
    part.mockReturnValue(box(-H * 0.65, LONG));
    sections.frame(frame(64));
    expect(sections.ending()).toBeCloseTo(0.5, 9);
    part.mockReturnValue(box(-H * 1.3, LONG));
    sections.frame(frame(80));
    expect(sections.ending()).toBeCloseTo(1, 9);
    // Past it, and gone from the screen: it stays done.
    part.mockReturnValue(box(-H * 3, LONG));
    sections.frame(frame(96));
    expect(sections.ending()).toBe(1);

    // Not known again until the next frame, once the screen has changed.
    sections.resize();
    expect(sections.ending()).toBe(Number.NEGATIVE_INFINITY);
    sections.frame(frame(112));
    expect(sections.ending()).toBe(1);
    sections.stop();
    expect(sections.ending()).toBe(Number.NEGATIVE_INFINITY);
  });

  it('measures the way to the ending in heights of its paper, not of the window', () => {
    show();
    // A phone whose address bar has gone: the window is taller than the paper.
    sized(one('[data-flood]'), { clientHeight: H - 60, clientWidth: W });
    const sections = createSections(root(), WIDE);
    place(one('#final'), (H - 60) / 2, LONG);
    sections.frame(frame(16));
    expect(sections.ending()).toBe(-0.5);
    sections.stop();
  });

  it('says an ending that is not pinned is nowhere near', () => {
    show({ words: 1300 });
    const sections = createSections(root(), WIDE);
    place(one('#final'), -50, 2000);
    sections.frame(frame(16));
    expect(sections.ending()).toBe(Number.NEGATIVE_INFINITY);
    sections.stop();
  });

  it('shrinks the last words to the screen where they are a little too tall for it', () => {
    show({ words: 1000 });
    const sections = createSections(root(), WIDE);
    expect(one('#final')).toHaveAttribute('data-pinned', '');
    expect(one('[data-flood] > .hf-wrap').style.getPropertyValue('--hf-end-fit')).toBe('0.8');
    sections.stop();
  });

  it('leaves the ending a plain paper section where its words would have to shrink too far', () => {
    show({ words: 1300 });
    place(one('#final h2'), H * 3);
    const sections = createSections(root(), WIDE);
    expect(one('#final')).not.toHaveAttribute('data-pinned');
    expect(one('#final h2')).not.toHaveAttribute('data-rise');
    place(one('#final'), 0, 900);
    sections.frame(frame(16));
    expect(one('[data-flood]')).not.toHaveAttribute('style');
    expect(one('[data-flood] > .hf-wrap')).not.toHaveAttribute('style');
    sections.stop();
  });

  // The paper is shut over the last heading until the circle opens, so "the heading is on the
  // screen" does not mean it can be seen. It is let go by the circle, not by the page's watcher.
  it('holds the last heading back until the paper is opening, and then lets it go for good', () => {
    show();
    place(one('#features h2'), H * 2);
    place(one('#final h2'), H * 3);
    const sections = createSections(root(), WIDE);
    const heading = one('#final h2');
    expect(heading).toHaveAttribute('data-rise', 'wait');
    expect(watched.has(heading)).toBe(false);
    expect(watched.has(one('#features h2'))).toBe(true);

    const part = place(one('#final'), 0, LONG);
    sections.frame(frame(16));
    expect(heading).toHaveAttribute('data-rise', 'wait');
    part.mockReturnValue(box(-H * 0.65, LONG));
    sections.frame(frame(32));
    expect(heading).toHaveAttribute('data-rise', 'go');
    part.mockReturnValue(box(0, LONG));
    sections.frame(frame(48));
    expect(heading).toHaveAttribute('data-rise', 'go');
    sections.stop();
  });

  // WebKit lays a held heading out taller than one that is not (its words are clipped boxes, and
  // WebKit stands those on their bottom edge). Seen there at 1920x600: the words were measured
  // 44px short, and the heading ended 4px under the header.
  it('measures the last words with their heading already held, as they will be shown', () => {
    const seen: (string | null)[] = [];
    show({
      words: () => {
        seen.push(one('#final h2').getAttribute('data-rise'));
        return 400;
      },
    });
    place(one('#final h2'), H * 3);
    const sections = createSections(root(), WIDE);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((state) => state === 'wait')).toBe(true);
    sections.stop();
  });

  it('does not hold back a last heading the visitor is already looking at', () => {
    show();
    place(one('#final h2'), 300);
    const sections = createSections(root(), WIDE);
    expect(one('#final h2')).not.toHaveAttribute('data-rise');
    sections.stop();
  });

  it('lets a held last heading go if the ending stops being pinned', () => {
    let words = 400;
    show({ words: () => words });
    place(one('#final h2'), H * 3);
    const sections = createSections(root(), WIDE);
    expect(one('#final h2')).toHaveAttribute('data-rise', 'wait');
    words = 1300;
    sections.resize();
    expect(one('#final')).not.toHaveAttribute('data-pinned');
    expect(one('#final h2')).toHaveAttribute('data-rise', 'go');
    sections.stop();
  });

  it('leaves both parts exactly as React drew them when it stops', () => {
    show();
    place(one('#final h2'), H * 3);
    const before = root().innerHTML;
    const sections = createSections(root(), WIDE);
    place(one('#features'), -H, H * 3);
    place(one('#final'), -H * 0.65, LONG);
    sections.frame(frame(16));
    expect(root().innerHTML).not.toBe(before);
    sections.stop();
    expect(root().innerHTML).toBe(before);
  });
});
