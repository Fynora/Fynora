import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { letterPath, playEntry, squarePath, throughScale, type Entry } from '../lib/entryOpening';
import { EntryOpening } from './EntryOpening';

const boxes = Array.from({ length: 6 }, (_, n) => ({ left: 100 + n * 90, top: 300, width: 78, height: 86 }));
const entry = (over: Partial<Entry> = {}): Entry => ({ digits: '481920', boxes, name: 'Asha', short: false, go: vi.fn(), ...over });
const cover = () => screen.queryByTestId('entry-opening');
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('EntryOpening', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
    // jsdom has no animations. What they look like is checked in a real browser.
    Element.prototype.animate = vi.fn() as unknown as Element['animate'];
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (Element.prototype as Partial<Element>).animate;
  });

  it('opens the app once, while the page is covered, and then takes itself away', async () => {
    render(<EntryOpening />);
    const e = entry();
    act(() => playEntry(e));
    expect(cover()).toHaveTextContent('Welcome to Fynora, Asha');
    expect(e.go).not.toHaveBeenCalled();
    await pass(1_000);
    expect(e.go).toHaveBeenCalledTimes(1);
    expect(cover()).toBeInTheDocument();
    await pass(2_000);
    expect(cover()).not.toBeInTheDocument();
    expect(e.go).toHaveBeenCalledTimes(1);
  });

  it('is much shorter for someone coming back', async () => {
    render(<EntryOpening />);
    act(() => playEntry(entry({ short: true })));
    await pass(1_500);
    expect(cover()).not.toBeInTheDocument();
  });

  it('has words without a name too', () => {
    render(<EntryOpening />);
    act(() => playEntry(entry({ name: null })));
    expect(screen.getByText('Welcome to Fynora')).toBeInTheDocument();
  });

  it.each([
    ['a click', () => fireEvent.click(cover()!)],
    ['the window being made narrower', () => { vi.stubGlobal('innerWidth', 500); fireEvent(window, new Event('resize')); }],
  ])('goes straight in on %s', async (_what, doIt) => {
    render(<EntryOpening />);
    const e = entry();
    act(() => playEntry(e));
    await pass(100);
    act(() => { doIt(); });
    expect(e.go).toHaveBeenCalledTimes(1);
    expect(cover()).not.toBeInTheDocument();
    await pass(6_000);
    expect(e.go).toHaveBeenCalledTimes(1);
  });

  it('is skipped by a key once the page is covered, not by Enter straight after the code or a held key', async () => {
    render(<EntryOpening />);
    const e = entry();
    act(() => playEntry(e));
    await pass(100);
    // Kept from the page underneath all the same; a shortcut is not.
    expect(fireEvent.keyDown(document.body, { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(document.body, { key: 'r', metaKey: true })).toBe(true);
    expect(e.go).not.toHaveBeenCalled();
    await pass(900);
    fireEvent.keyDown(document.body, { key: '0', repeat: true });
    expect(cover()).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(cover()).not.toBeInTheDocument();
    expect(e.go).toHaveBeenCalledTimes(1);
  });

  it("plays on when only the height changes, as when a phone's keyboard closes", async () => {
    render(<EntryOpening />);
    act(() => playEntry(entry()));
    await pass(100);
    vi.stubGlobal('innerHeight', 1_200);
    fireEvent(window, new Event('resize'));
    await pass(1_000);
    expect(cover()).toBeInTheDocument();
    await pass(2_000);
    expect(cover()).not.toBeInTheDocument();
  });

  it('goes straight in when the tab is hidden, before or during', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    render(<EntryOpening />);
    const before = entry();
    act(() => playEntry(before));
    expect(before.go).toHaveBeenCalledTimes(1);
    expect(cover()).not.toBeInTheDocument();

    hidden.mockReturnValue(false);
    const during = entry();
    act(() => playEntry(during));
    hidden.mockReturnValue(true);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(during.go).toHaveBeenCalledTimes(1);
    expect(cover()).not.toBeInTheDocument();
  });

  it('goes straight in when the browser cannot animate', async () => {
    delete (Element.prototype as Partial<Element>).animate;
    render(<EntryOpening />);
    const e = entry();
    act(() => playEntry(e));
    await pass(0);
    expect(e.go).toHaveBeenCalledTimes(1);
    expect(cover()).not.toBeInTheDocument();
  });

  it('goes straight in with no boxes to start from, or nothing to play it', () => {
    const none = entry();
    playEntry(none);
    expect(none.go).toHaveBeenCalledTimes(1);
    render(<EntryOpening />);
    const noBoxes = entry({ boxes: [] });
    playEntry(noBoxes);
    expect(noBoxes.go).toHaveBeenCalledTimes(1);
  });

  it('opens the app at once and only fades with reduced motion', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    render(<EntryOpening />);
    const e = entry();
    act(() => playEntry(e));
    expect(e.go).toHaveBeenCalledTimes(1);
    await pass(400);
    expect(cover()).not.toBeInTheDocument();
  });
});

describe('the mark as paths', () => {
  const place = { scale: 1, x: 38.5, y: 50 };
  it('puts the square and the F where BrandMark has them', () => {
    expect(squarePath(place)).toMatch(/^M26 4L74 4A22 22 0 0 1 96 26/);
    expect(letterPath(place)).toBe('M36 26L45 26L62 26A4 4 0 0 1 66 30L66 35A4 4 0 0 1 62 39L45 39L45 50L53 50A4 4 0 0 1 57 54L57 58A4 4 0 0 1 53 62L45 62L45 70A4 4 0 0 1 41 74L36 74A4 4 0 0 1 32 70L32 30A4 4 0 0 1 36 26Z');
  });
  it('never has a broken number, however little of it is drawn', () => {
    for (const t of [0, 0.01, 0.3, 0.99, 1]) expect(letterPath(place, t, t / 2, t / 3)).not.toMatch(/NaN|Infinity/);
  });
  it.each([[320, 568], [390, 844], [1440, 900], [3440, 1440], [800, 2400]])('ends wider and taller than a %i by %i window', (w, h) => {
    const s = throughScale(w, h);
    expect(13 * s).toBeGreaterThan(w);
    expect(48 * s).toBeGreaterThan(h);
  });
});
