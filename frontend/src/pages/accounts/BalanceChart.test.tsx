import { expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MonthBar } from '../../lib/accountMonths';
import { BalanceChart } from './BalanceChart';

const bar = (month: string, value: number | null, over: Partial<MonthBar> = {}): MonthBar => ({ month, value, statement: value !== null, ...over });
const show = (bars: MonthBar[], card = false, canImport = true) => render(<MemoryRouter><BalanceChart bars={bars} card={card} canImport={canImport} /></MemoryRouter>);
const three = [bar('2026-08', 100), bar('2026-09', null), bar('2026-10', 300.5), bar('2026-11', 200)];
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('is not drawn under three known months', () => {
  const { container } = show([bar('2026-09', 100), bar('2026-10', null), bar('2026-11', 200)]);
  expect(container).toBeEmptyDOMElement();
});

it('gives every month and amount in words, and starts on the newest', () => {
  show(three);
  expect(screen.getByRole('heading', { name: 'Balance at the end of each statement, 2026' })).toBeInTheDocument();
  expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
    'August, ₹100.00', 'September, no statement', 'October, ₹300.50', 'November, ₹200.00',
  ]);
  expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('November, ₹200.00');
  expect(screen.getByRole('status')).toHaveTextContent('Statement ending in November ₹200.00');
  press('October, ₹300.50');
  expect(screen.getByRole('status')).toHaveTextContent('Statement ending in October ₹300.50');
});

it('names the years when there are two', () => {
  show([bar('2025-12', 1), bar('2026-01', 2), bar('2026-02', 3)]);
  expect(screen.getByRole('heading', { name: 'Balance at the end of each statement, 2025 to 2026' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'December 2025, ₹1.00' })).toBeInTheDocument();
});

it("says what a card's bars are", () => {
  show(three, true);
  expect(screen.getByRole('heading', { name: 'Total due on each statement, 2026' })).toBeInTheDocument();
});

it('offers the import for a month with no statement, unless statements are not how this account gets its balance', () => {
  const { unmount } = show(three);
  press('September, no statement');
  expect(screen.getByRole('status')).toHaveTextContent('No statement ends in September.');
  expect(screen.getByRole('link', { name: 'Import it' })).toHaveAttribute('href', '/app/import');
  unmount();
  show(three, false, false);
  press('September, no statement');
  expect(screen.queryByRole('link')).toBeNull();
});

it('does not call a month missing when it is inside a longer statement, or when its statement printed no balance', () => {
  show([bar('2026-07', 1), bar('2026-08', null, { inside: true }), bar('2026-09', 2), bar('2026-10', null, { statement: true }), bar('2026-11', 3)]);
  press('August, inside a longer statement');
  expect(screen.getByRole('status')).toHaveTextContent('August is inside a longer statement.');
  press('October, balance not shown');
  expect(screen.getByRole('status')).toHaveTextContent("The statement ending in October didn't show this.");
  expect(screen.queryByRole('link')).toBeNull();
});

it('draws an overdrawn month and one of zero', () => {
  show([bar('2026-09', -500), bar('2026-10', 0), bar('2026-11', 0)]);
  expect(screen.getByRole('button', { name: 'September, -₹500.00' })).toBeInTheDocument();
  for (const mark of document.querySelectorAll<HTMLElement>('.acct-chart i')) expect(mark.style.height).toBe('4%');
});
