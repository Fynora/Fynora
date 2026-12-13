import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PublicFooter } from './PublicLayout';
import { SiteFooter } from '../pages/landing/SiteFooter';

describe('the Logo.dev credit', () => {
  it.each([
    ['the homepage', SiteFooter],
    ['every other public page', PublicFooter],
  ])('is in the footer of %s, as a link Logo.dev can follow and recognise', (_where, Footer) => {
    render(<MemoryRouter><Footer /></MemoryRouter>);

    const link = within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Logos provided by Logo.dev' });
    expect(link).toHaveAttribute('href', 'https://logo.dev');
    // Logo.dev checks the link by the address visitors come from, so it must not be hidden from them.
    expect(link.getAttribute('rel') ?? '').not.toMatch(/noreferrer|nofollow/);
  });
});
