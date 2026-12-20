import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthShell } from './AuthShell';

const HEADLINE = 'Upload a bank statement. See where every rupee went.';

describe('AuthShell', () => {
  it('leaves the main heading to the headline on the sign-in page', () => {
    render(<MemoryRouter><AuthShell><h2>Form</h2></AuthShell></MemoryRouter>);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toContain(HEADLINE);
    expect(screen.getByRole('heading', { level: 1, name: 'See where every rupee went.' })).toBeInTheDocument();
  });

  it('leaves the main heading to the form when the form is the page', () => {
    render(<MemoryRouter><AuthShell formIsMain><h1>Reset your password</h1></AuthShell></MemoryRouter>);
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Reset your password']);
    // Still drawn on computers, as plain words; phones get the logo without the moving headline.
    expect(screen.getByText('Upload a bank statement.').closest('.hidden.lg\\:block')).not.toBeNull();
    expect(screen.getAllByRole('link', { name: 'FYNORA' })).toHaveLength(2);
  });

  it('links to the legal pages under the form', () => {
    render(<MemoryRouter><AuthShell><p>Form</p></AuthShell></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Trust & Security' })).toHaveAttribute('href', '/trust');
  });
});
