import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, StaticRouter } from 'react-router-dom';
import { billingApi } from '../api/endpoints';
import { HOME_TITLE } from '../lib/siteUrl';
import HomeFilm from './HomeFilm';
import { resetBillingOffersCache } from './landing/offers';
import { INTENDED_BILLING_CYCLE_KEY } from './landing/plans';

const show = () =>
  render(
    <MemoryRouter>
      <HomeFilm />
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

describe('HomeFilm', () => {
  it('has one h1, eight sections in order, and every in-page link resolves', () => {
    show();
    const ids = [...document.querySelectorAll('main > section')].map((s) => s.id);
    expect(ids).toEqual(['film', '', 'features', 'ask-fyn', 'trust', 'pricing', 'faq', 'final']);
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
    expect(root.querySelector('.m-mobile-cta')).toBeNull();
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
        <HomeFilm />
      </StaticRouter>,
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelector('canvas')).toBeNull();
    expect(
      doc.querySelector('[hidden], [style*="display:none"], [style*="opacity:0"], [style*="visibility:hidden"]'),
    ).toBeNull();
    expect(doc.body.textContent).toContain('You kept ₹51,613 of the ₹1,24,812 that came in.');
    expect(doc.querySelectorAll('details[open]')).toHaveLength(9);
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
        <HomeFilm />
      </StaticRouter>,
    );
    expect(html).not.toContain('data-swap');

    const container = document.body.appendChild(document.createElement('div'));
    const changes = new MutationObserver(() => {});
    changes.observe(container, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-swap'] });
    const page = (
      <MemoryRouter>
        <HomeFilm />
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
