import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BankPageView } from './BankPage';
import { BANK_PAGES, bankPagePath } from './bankPages';
import { hero } from './landing/landing-config';

describe('BankPageView', () => {
  it("styles its sign-up button with the app's own colours, which exist on this page", () => {
    // The home page's --m-* colours are defined only inside its .marketing wrapper. A button that
    // read one here, outside it, had no background and white text: invisible on the light theme
    // (seen in a screenshot of the built page, 2026-11-10).
    for (const page of BANK_PAGES) {
      const view = render(<MemoryRouter initialEntries={[bankPagePath(page)]}><BankPageView page={page} /></MemoryRouter>);
      const cta = screen.getByRole('link', { name: hero.primaryCta });
      expect(cta).toHaveAttribute('href', '/auth');
      expect(cta).toHaveClass('bg-primary', 'text-on-primary');
      // Nothing on the page is styled by the home page's own classes or colours.
      expect(view.container.querySelector('.marketing'), page.slug).toBeNull();
      const borrowed = [...view.container.querySelectorAll('*')].flatMap((el) =>
        [...el.classList].filter((name) => /^(?:hf|m)-/.test(name)).concat(/--m-/.test(el.getAttribute('style') ?? '') ? ['--m- in a style'] : []),
      );
      expect(borrowed, page.slug).toEqual([]);
      view.unmount();
    }
  });
});
