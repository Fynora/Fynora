import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { billingApi, type BillingOffer } from '../../../api/endpoints';
import { everywhere, faq, finalCta, footer } from '../landing-config';
import { resetBillingOffersCache } from '../offers';
import { INTENDED_BILLING_CYCLE_KEY, PRICING_CARDS, priceForCycle, yearlySavingsPct } from '../plans';
import { COLUMNS, SiteFooter } from '../SiteFooter';
import { APP_STORE_URL } from '../../../lib/openInApp';
import { playQrPath, playStoreLink } from '../../../lib/playStoreLink';
import { EndingSection } from './EndingSection';
import { FaqSection } from './FaqSection';
import { PricingSection } from './PricingSection';

const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
const inRouter = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);
const CTA = 'Import a statement';

// A synthetic offer, shaped like GET /billing/offers. Its end is far in the future.
const plusOffer: BillingOffer = {
  planCode: 'PLUS', billingCycle: 'MONTHLY', code: 'SAMPLE2099', label: 'Sample offer',
  firstPeriodPrice: 125, regularPrice: 249, endsAt: '2099-11-07T18:30:00Z',
};

describe('PricingSection', () => {
  const plus = PRICING_CARDS.find((p) => p.id === 'plus')!;
  const price = (id: string) =>
    (document.querySelector(`[data-plan="${id}"] [data-price]`) as HTMLElement).textContent;

  beforeEach(() => {
    resetBillingOffersCache();
    localStorage.clear();
    vi.spyOn(billingApi, 'offers').mockResolvedValue([]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetBillingOffersCache();
  });

  it('has the heading and one card per plan on the public page', () => {
    const { container } = inRouter(<PricingSection />);
    expect(container.querySelector('section')).toHaveAttribute('id', 'pricing');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Simple pricing. GST included.');
    const cards = all(container, '[data-plan]');
    expect(cards.map((c) => c.getAttribute('data-plan'))).toEqual(PRICING_CARDS.map((p) => p.id));
    cards.forEach((card, i) => {
      const plan = PRICING_CARDS[i];
      expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent(plan.name);
      expect(card.querySelector('[data-price]')).toHaveTextContent(priceForCycle(plan, 'monthly').amount);
      const features = within(card).getAllByRole('listitem').map((li) => li.textContent);
      expect(features).toEqual(plan.features);
    });
  });

  it('gives each plan that can be bought one sign-up link, and no other', () => {
    const { container } = inRouter(<PricingSection />);
    const links = within(container.querySelector('#pricing') as HTMLElement).getAllByRole('link');
    expect(links).toHaveLength(PRICING_CARDS.filter((p) => p.availability === 'available').length);
    for (const link of links) {
      expect(link).toHaveAccessibleName(CTA);
      expect(link).toHaveAttribute('href', '/auth');
    }
  });

  it('says which plan includes GST', () => {
    inRouter(<PricingSection />);
    for (const plan of PRICING_CARDS) {
      const card = document.querySelector(`[data-plan="${plan.id}"]`) as HTMLElement;
      expect(within(card).queryAllByText('Incl. GST')).toHaveLength(plan.priceIncludesGst ? 1 : 0);
    }
  });

  it('starts on monthly, with the yearly price as the note', () => {
    inRouter(<PricingSection />);
    const group = screen.getByRole('group', { name: 'Billing cycle' });
    expect(within(group).getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Yearly' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(plus.secondaryPriceNote!)).toBeInTheDocument();
    expect(screen.queryByText(/^Save \d+%$/)).toBeNull();
  });

  it('shows the yearly price and the saving when Yearly is pressed, and remembers the choice', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    inRouter(<PricingSection />);
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));

    const yearly = priceForCycle(plus, 'yearly');
    expect(yearly.amount).not.toBe(priceForCycle(plus, 'monthly').amount);
    expect(price('plus')).toBe(yearly.amount);
    expect(screen.getByRole('button', { name: 'Yearly' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(yearly.note!)).toBeInTheDocument();
    expect(screen.getByText(`Save ${yearlySavingsPct(plus)}%`)).toBeInTheDocument();
    expect(setItem).toHaveBeenCalledWith(INTENDED_BILLING_CYCLE_KEY, 'yearly');
    expect(localStorage.getItem(INTENDED_BILLING_CYCLE_KEY)).toBe('yearly');
  });

  it('shows a live offer where the price goes', async () => {
    vi.mocked(billingApi.offers).mockResolvedValue([plusOffer]);
    inRouter(<PricingSection />);

    const badge = await screen.findByTestId('offer-badge-plus');
    expect(badge).toHaveTextContent('Sample offer · ends 7 Nov');
    const card = document.querySelector('[data-plan="plus"]') as HTMLElement;
    expect(price('plus')).toBe('₹125');
    expect(within(card).getByText('₹249').tagName).toBe('S');
    expect(within(card).getByText('₹125 for your first month, then ₹249/month')).toBeInTheDocument();
    expect(within(card).getByText('Incl. GST')).toBeInTheDocument();
    expect(price('free')).toBe('₹0');
  });

  it('shows the regular prices when the offers request fails', async () => {
    const offers = vi.mocked(billingApi.offers).mockRejectedValue(new Error('network'));
    inRouter(<PricingSection />);
    await waitFor(() => expect(offers).toHaveBeenCalled());
    expect(screen.queryByTestId('offer-badge-plus')).toBeNull();
    expect(price('plus')).toBe(plus.price);
  });

  it('never calls a plan the most popular', async () => {
    const { container } = inRouter(<PricingSection />);
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(container.textContent).not.toMatch(/most popular/i);
    expect(container.querySelector('table')).toBeNull();
  });

  describe('when the browser blocks storage', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    beforeEach(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
    });
    afterEach(() => Object.defineProperty(window, 'localStorage', real));

    it('still renders, and Yearly still changes the price', async () => {
      expect(() => window.localStorage).toThrow();
      inRouter(<PricingSection />);
      expect(price('plus')).toBe(plus.price);
      await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
      expect(price('plus')).toBe(priceForCycle(plus, 'yearly').amount);
    });
  });
});

describe('FaqSection', () => {
  it('shows all nine questions closed, with every answer in the markup word for word', () => {
    const { container } = render(<FaqSection />);
    expect(container.querySelector('section')).toHaveAttribute('id', 'faq');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(faq.title);
    const items = all(container, 'details');
    expect(items).toHaveLength(9);
    expect(faq.items).toHaveLength(9);
    items.forEach((item, i) => {
      const [question, answer] = faq.items[i];
      expect(item).not.toHaveAttribute('open');
      expect(item.querySelector('summary')).toHaveTextContent(question);
      expect(item.querySelector('p')!.textContent).toBe(answer);
    });
  });

  it('opens every answer for a print, and afterwards closes the ones the visitor had not opened', () => {
    const { container } = render(<FaqSection />);
    const items = all(container, 'details') as HTMLDetailsElement[];
    items[2].open = true;

    window.dispatchEvent(new Event('beforeprint'));
    expect(items.every((item) => item.open)).toBe(true);

    window.dispatchEvent(new Event('afterprint'));
    expect(items.map((item) => item.open)).toEqual(items.map((_, i) => i === 2));
  });

  it('leaves the answers alone after it has left the page', () => {
    const { container, unmount } = render(<FaqSection />);
    const items = all(container, 'details') as HTMLDetailsElement[];
    unmount();
    window.dispatchEvent(new Event('beforeprint'));
    expect(items.some((item) => item.open)).toBe(false);
  });
});

describe('EndingSection', () => {
  it('has one heading, the footnote and one sign-up link', () => {
    const { container } = inRouter(<EndingSection />);
    expect(container.querySelector('section')).toHaveAttribute('id', 'final');
    expect(container.querySelector('#final [data-flood]')).not.toBeNull();
    const headings = screen.getAllByRole('heading');
    expect(headings).toHaveLength(1);
    expect(headings[0].tagName).toBe('H2');
    expect(headings[0]).toHaveTextContent(`${finalCta.title} ${finalCta.titleLine2}`);
    expect(screen.getByText(finalCta.footnote)).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName(CTA);
    expect(links[0]).toHaveAttribute('href', '/auth');
  });
});

describe('SiteFooter', () => {
  const footerRoot = () => inRouter(<SiteFooter />).container;

  it('links to every address in its columns, with Security going to the trust section', () => {
    const root = footerRoot();
    const links = COLUMNS.flatMap((column) => column.links);
    expect(links).toHaveLength(18);
    for (const [label, href] of links) {
      expect(within(root).getByRole('link', { name: label }), label).toHaveAttribute('href', href);
    }
    // The page has one section for trust and security.
    expect(within(root).getByRole('link', { name: 'Security' })).toHaveAttribute('href', '#trust');
    expect(all(root, 'a').map((a) => a.getAttribute('href'))).not.toContain('#security');
    // "What it does" opens the block that lists the features, as "Features" in the top bar does.
    expect(within(root).getByRole('link', { name: 'What it does' })).toHaveAttribute('href', '#more-features');
    // The mark at the top of the footer goes home.
    expect(within(root).getByRole('link', { name: 'Fynora' })).toHaveAttribute('href', '/');
  });

  it('names its outside links, and opens each without handing the new tab this one', () => {
    const root = footerRoot();
    const instagram = `${footer.instagramHandle}: Fynora on Instagram (opens in a new tab)`;
    expect(within(root).getByRole('link', { name: instagram })).toHaveAttribute('href', footer.instagram);
    expect(within(root).getByRole('link', { name: footer.playStoreCta })).toHaveAttribute('href', playStoreLink('/', 'footer'));
    expect(within(root).getByRole('link', { name: footer.appStoreCta })).toHaveAttribute('href', APP_STORE_URL);
    const outside = all(root, 'a[target="_blank"]');
    expect(outside).toHaveLength(3);
    for (const link of outside) expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  // The footer is the last thing on a long page, and a phone does not draw its QR codes at all.
  it('leaves its pictures to load when the visitor gets near them', () => {
    const pictures = all(footerRoot(), 'img');
    expect(pictures.length).toBeGreaterThanOrEqual(4);
    for (const picture of pictures) {
      expect(picture, picture.getAttribute('alt')!).toHaveAttribute('loading', 'lazy');
      // Width and height stay, so the page does not jump when a picture arrives.
      expect(picture).toHaveAttribute('width');
      expect(picture).toHaveAttribute('height');
    }
  });

  it('says the mission, the principles, the credit lines and the tagline', () => {
    const root = footerRoot();
    const said = all(root, 'p').map((p) => p.textContent!);
    for (const line of [footer.mission, ...footer.principles, footer.appLabel, footer.trademark, footer.tagline]) {
      expect(said, line).toContain(line);
    }
    expect(said).toContain(`© ${new Date().getFullYear()} Fynora Technovation LLP. All rights reserved.`);
    expect(within(root).getByText('Logos provided by Logo.dev')).toBeInTheDocument();
  });

  // The sizes are the ones the stores' rules and a scanner need; StoreLinks.tsx says why.
  it('shows both store badges and both codes at their sizes', () => {
    const root = footerRoot();
    const pictures = all(root, 'img').map((img) => [img.getAttribute('alt'), img.getAttribute('width'), img.getAttribute('height')]);
    expect(pictures).toEqual([
      [footer.playQrAlt, '128', '128'],
      [footer.playStoreCta, '154', '60'],
      [footer.appStoreQrAlt, '128', '128'],
      [footer.appStoreCta, '120', '40'],
    ]);
    expect(within(root).getByAltText(footer.playQrAlt)).toHaveAttribute('src', playQrPath('/'));
  });

  it('says where the app is, above the badges', () => {
    const root = footerRoot();
    const note = within(root).getByText(everywhere.nativeNote);
    const badge = within(root).getByAltText(footer.playStoreCta);
    expect(note.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(root.querySelector('footer')).not.toBeNull();
  });
});
