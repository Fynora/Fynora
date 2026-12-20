import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthAssurances, AuthBrandPanel, AuthBrandStrip } from './AuthBrandPanel';
import { signInAssurances } from '../landing/landing-config';

function renderInRouter(ui: ReactNode) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('AuthBrandPanel', () => {
  it("shows the home page's headline as the main heading, and links the logo home", () => {
    renderInRouter(<AuthBrandPanel />);
    expect(screen.getByRole('heading', { level: 1 }))
      .toHaveTextContent('Upload a bank statement. See where every rupee went.');
    expect(screen.getByRole('link', { name: 'FYNORA' })).toHaveAttribute('href', '/');
  });

  it('labels the sample as a sample, and keeps it out of the reading order', () => {
    renderInRouter(<AuthBrandPanel />);
    expect(screen.getByText('Sample statement').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByText('Amazon Pay').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('follows the theme: one background across the page, with no line or colour of its own', () => {
    const { container } = renderInRouter(<><AuthBrandPanel /><AuthBrandStrip /></>);
    for (const side of container.children) {
      expect(side.className).not.toMatch(/\bbg-|border/);
      expect(side.querySelector('[style*="gradient"]')).toBeNull();
    }
  });

  it('reads both ticks', () => {
    renderInRouter(<AuthBrandPanel />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(signInAssurances);
  });
});

describe('AuthBrandStrip', () => {
  it('shows the logo and the second sentence only, as the main heading', () => {
    renderInRouter(<AuthBrandStrip />);
    expect(screen.getByRole('heading', { level: 1, name: 'See where every rupee went.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'FYNORA' })).toHaveAttribute('href', '/');
    expect(screen.queryByText('Sample statement')).not.toBeInTheDocument();
  });

  it('keeps the same words, but not as a heading, where the form has the main heading', () => {
    renderInRouter(<AuthBrandStrip headline="text" />);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.getByText('See where every rupee went.')).toHaveClass('sr-only');
  });

  it("lines up with the form's left edge on tablets, where the form is a 400px column", () => {
    renderInRouter(<AuthBrandStrip />);
    expect(screen.getByRole('link', { name: 'FYNORA' }).parentElement).toHaveClass('mx-auto', 'max-w-[400px]');
  });
});

describe('AuthAssurances', () => {
  it('passes its class on, so the phone copy can be hidden on computers', () => {
    renderInRouter(<AuthAssurances className="lg:hidden" />);
    expect(screen.getByRole('list')).toHaveClass('lg:hidden');
  });
});

// Product decision (2026-09-21): investments are not marketed. This is on the public sign-in and
// sign-up page, which once listed "Investment Tracking" as a headline feature.
it('does not market investment tracking', () => {
  const { container } = renderInRouter(<><AuthBrandPanel /><AuthBrandStrip /></>);
  expect(container.textContent ?? '').not.toMatch(/invest|portfolio/i);
});
