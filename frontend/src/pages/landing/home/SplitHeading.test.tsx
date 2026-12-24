import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { billingApi } from '../../../api/endpoints';
import { resetBillingOffersCache } from '../offers';
import { AskFynSection } from './AskFynSection';
import { EndingSection } from './EndingSection';
import { FaqSection } from './FaqSection';
import { NeverSection } from './NeverSection';
import { PricingSection } from './PricingSection';
import { RemembersSection } from './RemembersSection';
import { SplitHeading } from './SplitHeading';

describe('SplitHeading', () => {
  it('is an h2 with each word in its own pair of spans, and the whole sentence as its name', () => {
    render(<SplitHeading>Correct it once. It remembers.</SplitHeading>);
    const heading = screen.getByRole('heading', { level: 2, name: 'Correct it once. It remembers.' });
    expect(heading).toHaveAttribute('data-split');
    expect(heading).toHaveAttribute('aria-label', 'Correct it once. It remembers.');
    // The words read as the sentence, with ordinary spaces between them, so they wrap as words.
    expect(heading.textContent).toBe('Correct it once. It remembers.');
    const outer = [...heading.querySelectorAll('.hf-w')];
    expect(outer.map((word) => word.textContent)).toEqual(['Correct', 'it', 'once.', 'It', 'remembers.']);
    outer.forEach((word) => {
      expect(word).toHaveAttribute('aria-hidden', 'true');
      expect(word.children).toHaveLength(1);
      expect(word.firstElementChild!.tagName).toBe('SPAN');
    });
    expect([...heading.childNodes].filter((node) => node.nodeType === 3).map((node) => node.nodeValue)).toEqual([' ', ' ', ' ', ' ']);
  });

  it('draws nothing of its own on the page: no style, no class on the heading', () => {
    render(<SplitHeading>Anything else?</SplitHeading>);
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading).not.toHaveAttribute('style');
    expect(heading).not.toHaveAttribute('class');
    expect(heading.querySelector('[style]')).toBeNull();
  });

  it('keeps a sentence with odd spacing whole, and an empty one empty', () => {
    const { unmount } = render(<SplitHeading>{'  Two   words '}</SplitHeading>);
    const heading = screen.getByRole('heading', { level: 2, name: 'Two words' });
    expect(heading.textContent).toBe('Two words');
    unmount();
    render(<SplitHeading>{''}</SplitHeading>);
    expect(document.querySelector('h2')!.textContent).toBe('');
    expect(document.querySelector('.hf-w')).toBeNull();
  });
});

describe('the headings of the sections after the film', () => {
  beforeEach(() => {
    resetBillingOffersCache();
    vi.spyOn(billingApi, 'offers').mockResolvedValue([]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetBillingOffersCache();
  });

  it.each([
    ['the months', <RemembersSection key="a" />],
    ['Ask Fyn', <AskFynSection key="b" />],
    ['never', <NeverSection key="c" />],
    ['pricing', <PricingSection key="d" />],
    ['the questions', <FaqSection key="e" />],
  ])('%s: the h2 is split into words', (_, section) => {
    render(<MemoryRouter>{section}</MemoryRouter>);
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveAttribute('data-split');
    expect(headings[0].getAttribute('aria-label')).toBe(headings[0].textContent);
  });

  // The ending's heading is under the paper until the paper opens, so it is let go by the
  // ending's own movement and not by being on the screen: it is marked as the late one.
  it('the ending: the h2 is split into words, and marked as the one that comes late', () => {
    render(
      <MemoryRouter>
        <EndingSection />
      </MemoryRouter>,
    );
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading).toHaveAttribute('data-split', 'late');
    expect(heading.getAttribute('aria-label')).toBe(heading.textContent);
  });

  it('marks no other heading as late', () => {
    render(
      <MemoryRouter>
        <RemembersSection />
        <AskFynSection />
        <NeverSection />
        <PricingSection />
        <FaqSection />
      </MemoryRouter>,
    );
    expect(document.querySelectorAll('h2[data-split=""]')).toHaveLength(5);
    expect(document.querySelector('h2[data-split="late"]')).toBeNull();
  });
});
