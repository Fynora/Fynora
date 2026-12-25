import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import { answer, card, cardRow } from '../../test/fynData';
import { FynAnswerView } from './FynAnswerView';

vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));
const show = (over: Parameters<typeof answer>[0] = {}, today = '2026-12-25') =>
  render(<MemoryRouter><FynAnswerView answer={answer(over)} today={today} /></MemoryRouter>);
const rows = () => screen.getAllByRole('listitem').map((li) => li.textContent);

describe('FynAnswerView', () => {
  it('says the sentence, then its rows and total as text', async () => {
    const { container } = show();
    expect(screen.getByText('You spent ₹26,750 in November 2026.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
    expect(rows()).toEqual(['Rent1 payment₹18,000', 'Food & Dining21 payments₹9,650', 'Refunds1 payment+₹900', 'Total₹26,750']);
    expect(container.querySelectorAll('.fyn-bar')).toHaveLength(3);
    container.querySelectorAll('.fyn-bar').forEach((bar) => expect(bar).toHaveAttribute('aria-hidden', 'true'));
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('folds after eight rows, and keeps the total the server gave', async () => {
    const many = Array.from({ length: 11 }, (_, i) => cardRow(`Category ${i + 1}`, 1100 - i));
    show({ cards: [card({ rows: many, total: cardRow('Total', 99999) })] });
    expect(rows()).toHaveLength(9);
    expect(rows()[8]).toBe('Total₹99,999');
    await userEvent.click(screen.getByRole('button', { name: 'Show all 11' }));
    expect(rows()).toHaveLength(12);
    expect(screen.getAllByRole('listitem')[8]).toHaveFocus();
    expect(screen.queryByRole('button', { name: /show all/i })).toBeNull();
  });

  it('shows nine rows whole when folding would hide only one', () => {
    show({ cards: [card({ rows: Array.from({ length: 9 }, (_, i) => cardRow(`C${i}`, 9)), total: null })] });
    expect(rows()).toHaveLength(9);
  });

  it('draws months as columns, each read as its month and amount', () => {
    const months = [cardRow('October 2026', null, { partial: true }), cardRow('November 2026', 6440), cardRow('December 2026', 0, { partial: true })];
    show({ cards: [card({ shape: 'MONTHS', rows: [cardRow('Sample Cabs', 6440)], months, total: null })] });
    const list = screen.getByRole('list', { name: 'By month' });
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual([
      'October 2026: not known', 'November 2026: ₹6,440', 'December 2026: ₹0, part of the month',
    ]);
    expect(screen.getByText('Sample Cabs')).toBeInTheDocument();
  });

  it('draws more than six months as rows, with what is not known said so', () => {
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July'].map((m, i) => cardRow(`${m} 2026`, i === 0 ? null : 100 * i));
    show({ cards: [card({ shape: 'MONTHS', rows: [], months, total: null })] });
    expect(rows()[0]).toBe('January 2026Not known');
    expect(rows()[6]).toBe('July 2026₹600');
  });

  it('shows what is missing and a way to add it', () => {
    show({ note: 'Your card statement stops at 8 December, so the real figures may be higher.', offerStatement: true });
    expect(screen.getByText(/stops at 8 December/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add statement' })).toHaveAttribute('href', '/app/import');
  });

  it('leaves out a card in a shape it does not know, and still says what is missing', () => {
    show({ cards: [card({ shape: 'PIE' })], note: '5 to 12 November is missing.' });
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('You spent ₹26,750 in November 2026.')).toBeInTheDocument();
    expect(screen.getByText('5 to 12 November is missing.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add statement' })).toBeNull();
  });

  it('shows notes on the figures, and the day of an old answer', () => {
    show({ cards: [card({ notes: ['₹900 that came back is taken off the total.'] })] }, '2026-12-27');
    expect(screen.getByText('₹900 that came back is taken off the total.')).toBeInTheDocument();
    expect(screen.getByText('As of 25 December')).toBeInTheDocument();
  });

  it('shows no empty list for a card without rows', () => {
    show({ cards: [card({ rows: [], total: null, notes: [] })] });
    expect(screen.queryByRole('list')).toBeNull();
  });
});
