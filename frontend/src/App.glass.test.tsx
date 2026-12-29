import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppShell } from './App';

vi.mock('./components/Sidebar', () => ({ Sidebar: () => <nav /> }));
vi.mock('./components/TopBar', () => ({ TopBar: ({ glass }: { glass?: boolean }) => <div data-testid="bar" data-glass={String(!!glass)} /> }));
vi.mock('./components/OfferPopup', () => ({ OfferPopup: () => null, OfferPopupBoundary: () => null }));
vi.mock('./components/GiftLetter', () => ({ GiftLetter: () => null }));

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><AppShell><p>page</p></AppShell></MemoryRouter>).container;

it.each(['/app', '/app/', '/App', '/app/insights', '/app/insights/', '/App/Insights', '/app/statements', '/app/statements/', '/app/import', '/app/import/', '/App/Import', '/app/transactions', '/app/transactions/', '/app/accounts', '/app/accounts/'])('has glass and the sticky bar at %s', (path) => {
  const shell = open(path).firstElementChild!;
  expect(shell).toHaveClass('glass-page');
  expect(shell.querySelector('.glass-backdrop')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.getByTestId('bar')).toHaveAttribute('data-glass', 'true');
});

it.each(['/app/transactions/more', '/app/reports', '/app/insights/more', '/app/settings', '/app/accounts/more', '/app/imports/abc'])('leaves %s as it was', (path) => {
  const shell = open(path).firstElementChild!;
  expect(shell.className).toBe('min-h-screen bg-bg flex');
  expect(shell.querySelector('main')!.className).toBe('flex-1 min-w-0 p-8 max-w-[1600px] max-lg:p-4');
  expect(shell.querySelector('.glass-backdrop')).toBeNull();
  expect(screen.getByTestId('bar')).toHaveAttribute('data-glass', 'false');
});
