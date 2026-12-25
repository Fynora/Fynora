import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { billingApi, type BillingOffer } from '../../../../api/endpoints';
import { trust } from '../../landing-config';
import { resetBillingOffersCache } from '../../offers';
import { CategoriesSection } from '../CategoriesSection';
import { homeCopy } from '../homeCopy';
import { NeverSection } from '../NeverSection';
import { PricingSection } from '../PricingSection';
import { layoutMode } from './mode';
import { COUNT_MS, countTo, createSections, driftOffset, neverReveal, phonePose, planEnter, reasonReveal } from './sections';

describe('driftOffset', () => {
  const W = 1800;

  it('starts both rows inside their own width', () => {
    expect(driftOffset(0, 0, W, 0)).toBeCloseTo(0, 6);
    expect(driftOffset(0, 0, W, 1)).toBeCloseTo(-W, 6);
  });

  it('comes round again after one row width, for scroll and for time', () => {
    for (const row of [0, 1] as const) {
      const speed = row === 0 ? 1 : 0.8;
      for (const [y, t] of [[0, 0], [130, 2.5], [4321, 61.25]] as const) {
        const at = driftOffset(y, t, W, row);
        expect(driftOffset(y + W / (0.45 * speed), t, W, row)).toBeCloseTo(at, 4);
        expect(driftOffset(y, t + W / (24 * speed), W, row)).toBeCloseTo(at, 4);
      }
    }
  });

  it('moves the first row left and the second right as the page scrolls or time passes', () => {
    expect(driftOffset(200, 0, W, 0)).toBeLessThan(driftOffset(100, 0, W, 0));
    expect(driftOffset(200, 0, W, 1)).toBeGreaterThan(driftOffset(100, 0, W, 1));
    expect(driftOffset(0, 3, W, 0)).toBeLessThan(driftOffset(0, 2, W, 0));
    expect(driftOffset(0, 3, W, 1)).toBeGreaterThan(driftOffset(0, 2, W, 1));
    // 0.45px a pixel scrolled and 24px a second; the second row at 0.8 of that.
    expect(driftOffset(100, 1, W, 0)).toBeCloseTo(-(100 * 0.45 + 24), 6);
    expect(driftOffset(100, 1, W, 1)).toBeCloseTo((100 * 0.45 + 24) * 0.8 - W, 6);
  });

  it('never shows the end of a row: always between minus one width and nothing', () => {
    for (const row of [0, 1] as const) {
      for (let y = -500; y < 30000; y += 371) {
        const at = driftOffset(y, y / 97, W, row);
        expect(at).toBeGreaterThanOrEqual(-W);
        expect(at).toBeLessThanOrEqual(0);
      }
    }
  });

  it('leaves a row it has no width for where it is', () => {
    for (const width of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(driftOffset(500, 3, width, 0)).toBe(0);
      expect(driftOffset(500, 3, width, 1)).toBe(0);
    }
    expect(driftOffset(Number.NaN, 3, W, 0)).toBe(0);
  });
});

describe('neverReveal', () => {
  const H = 800;

  it('is nothing while the line is below the screen', () => {
    expect(neverReveal(H * 1.1, H)).toEqual({ slide: 0, fill: 0 });
    expect(neverReveal(H * 3, H)).toEqual({ slide: 0, fill: 0 });
  });

  it('is whole by 56% up the screen, and stays whole above it', () => {
    expect(neverReveal(H * 0.44, H)).toEqual({ slide: 1, fill: 1 });
    expect(neverReveal(0, H)).toEqual({ slide: 1, fill: 1 });
    expect(neverReveal(-4000, H)).toEqual({ slide: 1, fill: 1 });
  });

  it('slides in first and is struck after, and neither goes back as the line climbs', () => {
    let last = { slide: 0, fill: 0 };
    for (let top = H * 1.1; top >= 0; top -= 8) {
      const now = neverReveal(top, H);
      expect(now.slide).toBeGreaterThanOrEqual(last.slide);
      expect(now.fill).toBeGreaterThanOrEqual(last.fill);
      expect(now.slide).toBeGreaterThanOrEqual(now.fill);
      last = now;
    }
    // In place by 35% up the screen; the strike only starts at 28%.
    expect(neverReveal(H * 0.65, H).slide).toBe(1);
    expect(neverReveal(H * 0.72, H).fill).toBe(0);
  });

  it('shows the line whole on a screen it has no height for', () => {
    for (const h of [0, -1, Number.NaN]) expect(neverReveal(300, h)).toEqual({ slide: 1, fill: 1 });
    expect(neverReveal(Number.NaN, H)).toEqual({ slide: 1, fill: 1 });
  });
});

describe('reasonReveal', () => {
  const H = 800;
  const N = 17;
  const whole = (top: number, count = N) => Array.from({ length: count }, (_, i) => reasonReveal(top, H, i, count));

  it('leaves every word faint, and readable, until the paragraph is well onto the screen', () => {
    for (const top of [H * 3, H * 1.1, H, H * 0.86]) expect(whole(top)).toEqual(whole(H * 3));
    expect(new Set(whole(H))).toEqual(new Set([0.28]));
  });

  it('lights the words in reading order as the paragraph climbs', () => {
    let before = whole(H);
    for (let top = H; top >= 0; top -= 8) {
      const now = whole(top);
      now.forEach((word, i) => {
        expect(word).toBeGreaterThanOrEqual(before[i]);
        expect(word).toBeGreaterThanOrEqual(0.28);
        expect(word).toBeLessThanOrEqual(1);
        if (i > 0) expect(word).toBeLessThanOrEqual(now[i - 1]);
      });
      before = now;
    }
    const part = whole(H * 0.6);
    expect(part[0]).toBe(1);
    expect(part[N - 1]).toBe(0.28);
  });

  it('has every word fully lit by the time the paragraph is 28% down the screen, however few words', () => {
    for (const count of [1, 2, 5, N, 60]) {
      expect(new Set(whole(H * 0.28, count))).toEqual(new Set([1]));
      expect(new Set(whole(-4000, count))).toEqual(new Set([1]));
    }
  });

  it('answers a screen it cannot use, or a word that is not there, with the lit word', () => {
    for (const h of [0, -1, Number.NaN]) expect(reasonReveal(300, h, 0, N)).toBe(1);
    expect(reasonReveal(Number.NaN, H, 0, N)).toBe(1);
    for (const count of [0, -3, Number.NaN]) expect(reasonReveal(H, H, 0, count)).toBe(1);
    expect(reasonReveal(H, H, Number.NaN, N)).toBe(1);
  });
});

describe('planEnter', () => {
  const H = 800;

  it('is nothing until the cards reach the screen, and whole half-way up it', () => {
    expect(planEnter(H * 1.2, H, 0)).toBe(0);
    expect(planEnter(H * 0.96, H, 0)).toBe(0);
    expect(planEnter(H * 0.5, H, 0)).toBe(1);
    expect(planEnter(-900, H, 0)).toBe(1);
  });

  it('brings each later card in a tenth of a screen after the one before', () => {
    expect(planEnter(H * 0.86, H, 1)).toBe(0);
    expect(planEnter(H * 0.4, H, 1)).toBe(1);
    for (let top = H; top >= 0; top -= 10) {
      expect(planEnter(top, H, 1)).toBeLessThanOrEqual(planEnter(top, H, 0));
      expect(planEnter(top, H, 1)).toBeCloseTo(planEnter(top + H * 0.1, H, 0), 6);
    }
  });

  it('never goes back as the cards climb', () => {
    let last = 0;
    for (let top = H * 1.1; top >= 0; top -= 6) {
      const now = planEnter(top, H, 0);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });

  it('shows the card whole when it cannot tell where it is', () => {
    for (const h of [0, -1, Number.NaN]) expect(planEnter(300, h, 0)).toBe(1);
    expect(planEnter(Number.NaN, H, 0)).toBe(1);
    expect(planEnter(300, H, Number.NaN)).toBe(1);
  });
});

describe('phonePose', () => {
  it('comes up from below turned well away, rests a little turned, and turns away again at the end', () => {
    expect(phonePose(0)).toEqual({ y: 90, ry: 50, rx: 22, rz: -9 });
    expect(phonePose(0.05)).toEqual({ y: 90, ry: 50, rx: 22, rz: -9 });
    for (const p of [0.3, 0.5, 0.8]) expect(phonePose(p)).toEqual({ y: 0, ry: -12, rx: 4, rz: 1.5 });
    expect(phonePose(1)).toEqual({ y: 0, ry: -48, rx: 4, rz: 1.5 });
  });

  it('never jumps on the way, and stays inside its ends', () => {
    let last = phonePose(0);
    for (let p = 0; p <= 1.0001; p += 0.005) {
      const now = phonePose(p);
      expect(Math.abs(now.ry - last.ry)).toBeLessThan(2.5);
      expect(Math.abs(now.y - last.y)).toBeLessThan(4);
      expect(now.ry).toBeGreaterThanOrEqual(-48);
      expect(now.ry).toBeLessThanOrEqual(50);
      last = now;
    }
  });

  it('leans towards where a mouse is: up to 8 degrees across and 5 up', () => {
    expect(phonePose(0.5, 1, 1)).toEqual({ y: 0, ry: -4, rx: -1, rz: 1.5 });
    expect(phonePose(0.5, -1, -1)).toEqual({ y: 0, ry: -20, rx: 9, rz: 1.5 });
    // More than the whole way is the whole way.
    expect(phonePose(0.5, 7, -7)).toEqual({ y: 0, ry: -4, rx: 9, rz: 1.5 });
  });

  it('is the pose at rest for a place that is not a number', () => {
    expect(phonePose(Number.NaN)).toEqual({ y: 0, ry: -12, rx: 4, rz: 1.5 });
    expect(phonePose(0.5, Number.NaN, Number.NaN)).toEqual({ y: 0, ry: -12, rx: 4, rz: 1.5 });
  });
});

describe('countTo', () => {
  it('starts at the one price and ends at the other', () => {
    expect(countTo(249, 1999, 0)).toBe(249);
    expect(countTo(249, 1999, 1)).toBe(1999);
    expect(countTo(1999, 249, 0)).toBe(1999);
    expect(countTo(1999, 249, 1)).toBe(249);
  });

  it('only ever goes towards the end, in whole rupees between the two', () => {
    for (const [from, to] of [[249, 1999], [1999, 249]] as const) {
      let last: number = from;
      for (let t = 0; t <= 1.0001; t += 0.01) {
        const now = countTo(from, to, t);
        expect(Number.isInteger(now)).toBe(true);
        expect(now).toBeGreaterThanOrEqual(249);
        expect(now).toBeLessThanOrEqual(1999);
        if (to > from) expect(now).toBeGreaterThanOrEqual(last);
        else expect(now).toBeLessThanOrEqual(last);
        last = now;
      }
    }
  });

  it('is at one end or the other for a time outside the count', () => {
    expect(countTo(249, 1999, -3)).toBe(249);
    expect(countTo(249, 1999, 7)).toBe(1999);
    expect(countTo(249, 1999, Number.NaN)).toBe(1999);
  });
});

// A synthetic offer, shaped like GET /billing/offers. Its end is far in the future.
const plusOffer: BillingOffer = {
  planCode: 'PLUS', billingCycle: 'YEARLY', code: 'SAMPLE2099', label: 'Sample offer',
  firstPeriodPrice: 999, regularPrice: 1999, endsAt: '2099-11-07T18:30:00Z',
};

describe('createSections', () => {
  const H = 800;
  const WIDE = layoutMode(1440, H);
  let seen: ((entries: Partial<IntersectionObserverEntry>[]) => void) | null;
  let asked: IntersectionObserverInit | undefined;
  let watched: Set<Element>;
  let observers: number;

  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const root = () => document.querySelector<HTMLElement>('[data-home-film]')!;
  const place = (el: Element, top: number, height = 80) =>
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + height, left: 0, right: 600, width: 600, height, x: 0, y: top, toJSON: () => ({}) });
  const frame = (t: number, y = 0) => ({ y, dt: 16, t });
  const price = () => document.querySelector('[data-plan="plus"] [data-price]')!.textContent;
  const amount = () => Number(price()!.replace(/\D/g, ''));
  /** Lets the page's own watchers of its text run: they are told after the change, not during it. */
  const settle = () => act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });

  function show(offers: BillingOffer[] = []) {
    vi.spyOn(billingApi, 'offers').mockResolvedValue(offers);
    render(
      <MemoryRouter>
        <div data-home-film="" className="home-film" data-film="on">
          <CategoriesSection />
          <NeverSection />
          <PricingSection />
        </div>
      </MemoryRouter>,
    );
    // The test browser lays nothing out: each row is given a width, as wide as two sets of names.
    for (const row of all('[data-drift]')) Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 3600 });
  }

  beforeEach(() => {
    resetBillingOffersCache();
    localStorage.clear();
    seen = null;
    watched = new Set();
    observers = 0;
    vi.stubGlobal('innerHeight', H);
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void, options?: IntersectionObserverInit) {
          seen = callback;
          asked = options;
          observers += 1;
        }
        observe(el: Element) {
          watched.add(el);
        }
        unobserve(el: Element) {
          watched.delete(el);
        }
        disconnect() {
          watched.clear();
          observers -= 1;
        }
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetBillingOffersCache();
  });

  it('runs the two rows of names opposite ways while they are on screen, and leaves them alone while they are not', () => {
    show();
    const band = document.querySelector('#categories')!;
    const rows = all('[data-drift]');
    const sections = createSections(root(), WIDE);
    sections.resize();

    const away = place(band, 2000);
    sections.frame(frame(1000, 400));
    expect(rows.map((row) => row.style.transform)).toEqual(['', '']);

    away.mockRestore();
    place(band, 300, 260);
    sections.frame(frame(1000, 400));
    // Half the row is one set of names: 1800px. 400 * 0.45 + 1 * 24 = 204.
    expect(rows[0].style.transform).toBe('translate3d(-204px, 0px, 0px)');
    expect(rows[1].style.transform).toBe('translate3d(-1636.8px, 0px, 0px)');
    sections.frame(frame(2000, 400));
    expect(rows[0].style.transform).toBe('translate3d(-228px, 0px, 0px)');
    expect(rows[1].style.transform).toBe('translate3d(-1617.6px, 0px, 0px)');
    sections.stop();
  });

  // A set of names narrower than the screen would show the row's end as it ran. One row running
  // beside one standing still would look broken, so then neither runs.
  it('runs neither row on a screen wider than one set of either row’s names', () => {
    show();
    const rows = all('[data-drift]');
    Object.defineProperty(rows[1], 'scrollWidth', { configurable: true, value: 5000 });
    const across = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(2000);
    place(document.querySelector('#categories')!, 300, 260);
    const sections = createSections(root(), WIDE);
    sections.frame(frame(1000, 400));
    expect(rows.map((row) => row.getAttribute('style'))).toEqual([null, null]);

    across.mockReturnValue(1500);
    sections.resize();
    sections.frame(frame(1016, 400));
    expect(rows.map((row) => row.style.transform.startsWith('translate3d('))).toEqual([true, true]);

    // The window is made wider again: both go back to where they stand.
    across.mockReturnValue(2000);
    sections.resize();
    sections.frame(frame(1032, 400));
    expect(rows.map((row) => row.style.transform)).toEqual(['none', 'none']);
    sections.stop();
    expect(rows.map((row) => row.getAttribute('style'))).toEqual([null, null]);
  });

  it('slides each "never" line in and strikes it as it crosses the screen', () => {
    show();
    const lines = all('[data-never]');
    const sections = createSections(root(), WIDE);
    sections.resize();
    place(lines[0], H * 0.44);
    place(lines[1], H * 0.8);
    place(lines[2], H * 1.05);
    place(lines[3], H * 2);
    place(lines[4], H * 2.2);
    sections.frame(frame(0));

    expect(lines[0].style.transform).toBe('translateX(0vw)');
    expect(lines[0].querySelector('span')!.style.getPropertyValue('--hf-struck')).toBe('1');
    const part = neverReveal(H * 0.8, H);
    expect(part.slide).toBeGreaterThan(0);
    expect(part.slide).toBeLessThan(1);
    expect(lines[1].style.transform).toBe(`translateX(${Math.round((1 - part.slide) * -12 * 1000) / 1000}vw)`);
    expect(lines[1].querySelector('span')!.style.getPropertyValue('--hf-struck')).toBe('0');
    expect(lines[2].style.transform).toBe('translateX(-12vw)');
    // A line far below is not touched: the stylesheet draws it whole, as on the plain page.
    expect(lines[3].getAttribute('style')).toBeNull();
    expect(lines[3].querySelector('span')!.getAttribute('style')).toBeNull();
    sections.stop();
  });

  it('lights the reason word by word as it climbs the screen, and leaves it lit', () => {
    show();
    const reason = document.querySelector('.hf-why')!;
    const words = all('.hf-why > span');
    const said = () => words.map((word) => word.style.getPropertyValue('--hf-said'));
    const sections = createSections(root(), WIDE);

    // Far below the screen it is not touched: the stylesheet draws it whole, as on the plain page.
    place(reason, H * 2, 120);
    sections.frame(frame(0));
    expect(words.map((word) => word.getAttribute('style'))).toEqual(words.map(() => null));

    place(reason, H * 0.6, 120);
    sections.frame(frame(16));
    expect(said()).toEqual(words.map((_, i) => String(Math.round(reasonReveal(H * 0.6, H, i, words.length) * 1000) / 1000)));
    expect(said()[0]).toBe('1');
    expect(said()[words.length - 1]).toBe('0.28');

    for (const top of [H * 0.2, -H * 3]) {
      place(reason, top, 120);
      sections.frame(frame(32));
      expect(new Set(said())).toEqual(new Set(['1']));
    }
    sections.stop();
    expect(words.map((word) => word.getAttribute('style'))).toEqual(words.map(() => null));
  });

  it('brings the plan cards in one after the other as they reach the screen', () => {
    show();
    const cards = all('.hf-plan');
    const plans = document.querySelector('.hf-plans')!;
    const sections = createSections(root(), WIDE);
    sections.resize();

    const far = place(plans, H * 3, 500);
    sections.frame(frame(0));
    expect(cards.map((card) => card.getAttribute('style'))).toEqual([null, null]);

    far.mockRestore();
    const entering = place(plans, H * 0.7, 500);
    sections.frame(frame(16));
    const [first, second] = cards.map((card) => Number(card.style.getPropertyValue('--hf-in')));
    expect(first).toBeCloseTo(planEnter(H * 0.7, H, 0), 3);
    expect(second).toBeCloseTo(planEnter(H * 0.7, H, 1), 3);
    expect(second).toBeLessThan(first);

    entering.mockRestore();
    place(plans, H * 0.2, 500);
    sections.frame(frame(32));
    expect(cards.map((card) => card.style.getPropertyValue('--hf-in'))).toEqual(['1', '1']);
    sections.stop();
  });

  it('leans a plan card towards a mouse over it, and straightens it when the mouse leaves', () => {
    show();
    const [free, plus] = all('.hf-plan');
    place(plus, 100, 400);
    const sections = createSections(root(), WIDE, { leans: true });
    sections.resize();

    fireEvent.pointerMove(plus.querySelector('h3')!, { clientX: 600, clientY: 100 });
    // The far right of the card's top edge: turned 3.5 degrees to the right, tipped 3 back.
    expect(plus.style.getPropertyValue('--hf-ry')).toBe('3.5deg');
    expect(plus.style.getPropertyValue('--hf-rx')).toBe('3deg');
    expect(free.style.getPropertyValue('--hf-ry')).toBe('');

    fireEvent.pointerLeave(plus);
    expect(plus.style.getPropertyValue('--hf-ry')).toBe('0deg');
    expect(plus.style.getPropertyValue('--hf-rx')).toBe('0deg');
    sections.stop();

    fireEvent.pointerMove(plus, { clientX: 300, clientY: 300 });
    expect(plus.getAttribute('style')).toBeNull();
  });

  it('leans nothing without a mouse, or where the cards stand one above the other', () => {
    show();
    const plus = all('.hf-plan')[1];
    place(plus, 100, 400);
    const touch = createSections(root(), WIDE);
    fireEvent.pointerMove(plus, { clientX: 600, clientY: 100 });
    expect(plus.getAttribute('style')).toBeNull();
    touch.stop();

    const phone = createSections(root(), layoutMode(390, 800), { leans: true });
    fireEvent.pointerMove(plus, { clientX: 600, clientY: 100 });
    expect(plus.getAttribute('style')).toBeNull();
    phone.stop();
  });

  // A laptop with a touch screen has a mouse, and fingers too.
  it('does not lean a card towards a finger, on a device that also has a mouse', () => {
    show();
    const plus = all('.hf-plan')[1];
    place(plus, 100, 400);
    const sections = createSections(root(), WIDE, { leans: true });
    fireEvent.pointerMove(plus, { clientX: 600, clientY: 100, pointerType: 'touch' });
    expect(plus.getAttribute('style')).toBeNull();
    fireEvent.pointerMove(plus, { clientX: 600, clientY: 100, pointerType: 'mouse' });
    expect(plus.style.getPropertyValue('--hf-ry')).toBe('3.5deg');
    sections.stop();
  });

  // A heading held down is out of sight, so the rule that lets it go must not be one a heading
  // can fail to meet. "Three tenths of it showing" is such a rule for a heading taller than three
  // screens; "its box has come 20px onto the screen" is met by every heading.
  it('lets a heading go by its box reaching the screen, whatever the heading’s size', () => {
    show();
    for (const heading of all('h2[data-split]')) place(heading, H * 2.5);
    const sections = createSections(root(), WIDE);
    expect(asked).toEqual({ rootMargin: '0px 0px -20px 0px', threshold: 0 });
    sections.stop();
  });

  it('holds each split heading down until it is seen, then lets its words rise one after another, once', () => {
    show();
    const headings = all('h2[data-split]');
    expect(headings.map((h) => h.textContent)).toEqual([trust.title, homeCopy.pricingHeading]);
    expect(homeCopy.pricingHeading.split(' ')).toHaveLength(4);
    headings.forEach((heading) => place(heading, H * 2.5));
    const sections = createSections(root(), WIDE);

    expect(headings.map((h) => h.getAttribute('data-rise'))).toEqual(['wait', 'wait']);
    expect([...watched]).toEqual(headings);
    const words = [...headings[1].querySelectorAll<HTMLElement>('.hf-w > span')];
    expect(words.map((word) => word.style.transitionDelay)).toEqual(['0ms', '55ms', '110ms', '165ms']);

    act(() => seen!([{ target: headings[1], isIntersecting: false }]));
    expect(headings[1].getAttribute('data-rise')).toBe('wait');
    act(() => seen!([{ target: headings[1], isIntersecting: true }]));
    expect(headings.map((h) => h.getAttribute('data-rise'))).toEqual(['wait', 'go']);
    expect([...watched]).toEqual([headings[0]]);
    // An entry that names nothing of ours changes nothing.
    act(() => seen!([{ isIntersecting: true }, { target: document.body, isIntersecting: true }]));
    expect(headings[0].getAttribute('data-rise')).toBe('wait');

    // A change of screen size does not hide a heading that has risen.
    sections.resize(layoutMode(390, 800));
    expect(headings.map((h) => h.getAttribute('data-rise'))).toEqual(['wait', 'go']);

    sections.stop();
    expect(headings.map((h) => h.getAttribute('data-rise'))).toEqual([null, null]);
    expect(observers).toBe(0);
  });

  // Taking a heading the visitor is looking at away, to bring it back, would be a blink.
  it('leaves a heading that is already on the screen, or passed, as it is', () => {
    show();
    const headings = all('h2[data-split]');
    place(headings[0], -300);
    place(headings[1], H - 1);
    const onScreen = createSections(root(), WIDE);
    expect(headings.map((h) => h.getAttribute('data-rise'))).toEqual([null, null]);
    expect(observers).toBe(0);
    expect(headings[1].querySelector('[style]')).toBeNull();
    onScreen.stop();

    vi.restoreAllMocks();
    place(headings[0], 200);
    place(headings[1], H);
    const oneBelow = createSections(root(), WIDE);
    expect(headings.map((h) => h.getAttribute('data-rise'))).toEqual([null, 'wait']);
    expect([...watched]).toEqual([headings[1]]);
    oneBelow.stop();
  });

  it('holds no heading down in a browser that cannot say when one is seen', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    show();
    all('h2[data-split]').forEach((heading) => place(heading, H * 2.5));
    const sections = createSections(root(), WIDE);
    expect(all('h2[data-split]').map((h) => h.getAttribute('data-rise'))).toEqual([null, null]);
    sections.stop();
  });

  it('counts the price from the one cycle to the other over 700ms, and ends on the page’s own words', async () => {
    show();
    await settle();
    const sections = createSections(root(), WIDE);
    sections.resize();
    expect(price()).toBe('₹249');

    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await settle();
    // Not a frame at the new price before the count: it starts from the old one.
    expect(price()).toBe('₹249');
    // A number that is part-way is not read out by a screen reader.
    const plusPrice = document.querySelector('[data-plan="plus"] [data-price]')!;
    expect(plusPrice).toHaveAttribute('aria-hidden', 'true');
    sections.frame(frame(900));
    sections.frame(frame(900 + COUNT_MS / 2));
    expect(plusPrice).toHaveAttribute('aria-hidden', 'true');
    sections.frame(frame(900 + COUNT_MS));
    expect(price()).toBe('₹1,999');
    expect(plusPrice).not.toHaveAttribute('aria-hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    sections.frame(frame(950 + COUNT_MS));
    sections.frame(frame(950 + COUNT_MS * 2));
    expect(price()).toBe('₹249');
    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await settle();

    const shown: number[] = [];
    for (let t = 1000; t <= 1000 + COUNT_MS + 32; t += 16) {
      sections.frame(frame(t));
      shown.push(amount());
    }
    expect(shown[0]).toBe(249);
    expect(shown[shown.length - 1]).toBe(1999);
    expect(price()).toBe('₹1,999');
    expect(new Set(shown).size).toBeGreaterThan(20);
    shown.forEach((now, i) => {
      expect(now).toBeGreaterThanOrEqual(i ? shown[i - 1] : 249);
      expect(now).toBeLessThanOrEqual(1999);
    });
    // The numbers between are written as the page writes its own.
    sections.frame(frame(5000));
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    sections.frame(frame(6000));
    sections.frame(frame(6000 + COUNT_MS / 2));
    expect(price()).toMatch(/^₹(\d{3}|1,\d{3})$/);
    sections.frame(frame(6000 + COUNT_MS));
    expect(price()).toBe('₹249');
    // The free plan's price is the same in both cycles and was never touched.
    expect(document.querySelector('[data-plan="free"] [data-price]')!.textContent).toBe('₹0');
    sections.stop();
  });

  it('turns round from where it is when the cycle is pressed again part-way', async () => {
    show();
    await settle();
    const sections = createSections(root(), WIDE);
    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await settle();
    sections.frame(frame(1000));
    sections.frame(frame(1000 + COUNT_MS * 0.3));
    const partWay = amount();
    expect(partWay).toBeGreaterThan(249);
    expect(partWay).toBeLessThan(1999);

    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    expect(amount()).toBe(partWay);
    sections.frame(frame(2000));
    sections.frame(frame(2000 + COUNT_MS * 0.5));
    expect(amount()).toBeLessThan(partWay);
    expect(amount()).toBeGreaterThan(249);
    sections.frame(frame(2000 + COUNT_MS));
    expect(price()).toBe('₹249');
    sections.stop();
  });

  // A translator, or an extension, can wrap the number in an element of its own while it counts.
  // That is not the page changing its price: the count goes on, and still ends on the page's own.
  it('goes on to the page’s own price when something else rewraps the number part-way', async () => {
    show();
    await settle();
    const sections = createSections(root(), WIDE);
    const el = document.querySelector('[data-plan="plus"] [data-price]')!;
    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await settle();
    sections.frame(frame(1000));
    sections.frame(frame(1000 + COUNT_MS * 0.4));
    const partWay = price();
    expect(amount()).toBeGreaterThan(249);
    expect(amount()).toBeLessThan(1999);

    const wrap = document.createElement('font');
    wrap.textContent = partWay;
    el.replaceChildren(wrap);
    await settle();
    expect(el).toHaveAttribute('aria-hidden', 'true');
    sections.frame(frame(1000 + COUNT_MS * 0.6));
    expect(amount()).toBeGreaterThan(Number(partWay.replace(/\D/g, '')));
    sections.frame(frame(1000 + COUNT_MS));
    expect(price()).toBe('₹1,999');
    expect(el).not.toHaveAttribute('aria-hidden');

    // The page's next change is still taken up.
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    sections.frame(frame(3000));
    sections.frame(frame(3000 + COUNT_MS));
    expect(price()).toBe('₹249');
    sections.stop();
  });

  it('ends on the first price when the cycle is pressed there and back before a frame is drawn', async () => {
    show();
    await settle();
    const sections = createSections(root(), WIDE);
    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    for (const t of [1000, 1016, 1000 + COUNT_MS, 1000 + COUNT_MS * 2]) {
      sections.frame(frame(t));
      expect(price()).toBe('₹249');
    }
    expect(document.querySelector('[data-plan="plus"] [data-price]')).not.toHaveAttribute('aria-hidden');
    sections.stop();
  });

  it('leaves the page’s own price when it is stopped part-way through a count', async () => {
    show();
    await settle();
    const sections = createSections(root(), WIDE);
    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await settle();
    sections.frame(frame(1000));
    sections.frame(frame(1200));
    expect(price()).not.toBe('₹1,999');
    sections.stop();
    expect(price()).toBe('₹1,999');
    expect(document.querySelector('[data-plan="plus"] [data-price]')).not.toHaveAttribute('aria-hidden');

    // And it has let go: the next press is the page's alone.
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    expect(price()).toBe('₹249');
  });

  it('counts nothing where a live offer is shown: the offer block is swapped in whole', async () => {
    show([plusOffer]);
    await settle();
    const sections = createSections(root(), WIDE);
    expect(price()).toBe('₹249');

    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    await waitFor(() => expect(document.querySelector('[data-plan="plus"] [data-price]')).toHaveAttribute('data-price', 'offer'));
    await settle();
    expect(price()).toBe('₹999');
    sections.frame(frame(1000));
    sections.frame(frame(1300));
    expect(price()).toBe('₹999');

    // Back to the cycle with no offer: the plain price comes back whole too, not counted from the offer's.
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    await settle();
    expect(price()).toBe('₹249');
    sections.frame(frame(2000));
    expect(price()).toBe('₹249');
    sections.stop();
  });

  it('leaves the page exactly as React drew it when it stops', async () => {
    show();
    await settle();
    const before = root().outerHTML;
    all('h2[data-split]').forEach((heading) => place(heading, H * 2.5));
    const sections = createSections(root(), WIDE, { leans: true });
    sections.resize();

    place(document.querySelector('#categories')!, 100, 260);
    all('[data-never]').forEach((line, i) => place(line, 300 + i * 90));
    place(document.querySelector('.hf-plans')!, 500, 500);
    place(all('.hf-plan')[1], 500, 400);
    act(() => seen!([{ target: all('h2[data-split]')[0], isIntersecting: true }]));
    fireEvent.pointerMove(all('.hf-plan')[1], { clientX: 200, clientY: 600 });
    sections.frame(frame(1000, 900));
    sections.frame(frame(1016, 930));
    expect(root().outerHTML).not.toBe(before);

    sections.stop();
    expect(root().outerHTML).toBe(before);
    // Stopped is stopped: a late frame, a late sighting and a second stop do nothing.
    sections.frame(frame(1032, 960));
    sections.resize();
    sections.stop();
    expect(root().outerHTML).toBe(before);
  });

  it('does nothing, and throws nothing, on a page with none of these sections', () => {
    render(<div data-home-film="" />);
    const sections = createSections(root(), WIDE, { leans: true });
    sections.resize();
    sections.frame(frame(0));
    sections.stop();
    expect(root().outerHTML).toBe('<div data-home-film=""></div>');
    expect(observers).toBe(0);
  });
});
