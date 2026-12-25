import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { InsightsPage, InsightsStep } from '../../api/endpoints';
import { HeadlineCard, HeadlineWaiting } from './HeadlineCard';

import { trackNavigation } from '../../lib/trackNavigation';

vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

// Every name and amount here is invented.
const food: InsightsStep = {
  categoryId: 'c-food', category: 'Food', change: 4860, current: 12860, average: 8000, newThisMonth: false,
  reason: 'You ordered more often.', figures: '14 orders, usually 8.',
  payees: [{ name: 'Sample Kitchen', amount: 3100, count: null }, { name: 'Tea Point', amount: -240, count: null }],
  paymentCount: 60,
  payments: [
    { id: 'p-1', date: '2026-11-28', name: 'Sample Kitchen', amount: 640 },
    { id: 'p-2', date: '2026-11-20', name: 'Sample Kitchen', amount: -200 },
  ],
};
const travel: InsightsStep = {
  ...food, categoryId: null, category: 'Travel', change: -900, newThisMonth: true, reason: null, figures: null, payees: [], paymentCount: 0, payments: [],
};
function page(over: Partial<InsightsPage> = {}): InsightsPage {
  return {
    state: 'COMPARE', month: '2026-11', headline: 'November cost ₹8,420 more than usual.', headlineReason: 'Most of it was food.',
    total: 61340, fullMonth: null, fullMonthNote: null, coveredFrom: '2026-11-01', coveredThrough: '2026-11-30', missingStatements: null,
    comparison: {
      months: ['2026-08', '2026-09', '2026-10'], averageLabel: '3-month average', average: 52920, current: 61340, difference: 8420,
      cardBillsNote: null, steps: [food, travel], everythingElse: 4460,
    },
    smallPayments: null, moneyBack: [], stoodOut: [], questions: [], aiAnswers: false, ...over,
  };
}
function draw(over: Partial<InsightsPage> = {}) {
  const onMonth = vi.fn(); const onImport = vi.fn(); const track = vi.fn();
  render(<MemoryRouter><HeadlineCard page={page(over)} onMonth={onMonth} onImport={onImport} track={track} /></MemoryRouter>);
  return { onMonth, onImport, track };
}

describe('HeadlineCard', () => {
  it('says the month in one sentence with its reason, and what it is compared with', () => {
    draw();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('November cost ₹8,420 more than usual. Most of it was food.');
    expect(screen.getByText('₹61,340 went out in November. August to October averaged ₹52,920 a month.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See November in Reports' })).toHaveAttribute('href', '/app/reports?month=2026-11');
  });

  it('names one earlier month as itself, not as an average', () => {
    const c = page().comparison!;
    draw({ state: 'COMPARE_ONE', comparison: { ...c, months: ['2026-10'], averageLabel: 'October' } });
    expect(screen.getByText('₹61,340 went out in November. October was ₹52,920.')).toBeInTheDocument();
  });

  it('explains card bills left out, with the figure compared when it differs from the total', () => {
    const c = page().comparison!;
    draw({ total: 70000, comparison: { ...c, cardBillsNote: 'Card bills are not compared.' } });
    expect(screen.getByText('₹70,000 went out in November. Card bills are not compared. Without them it was ₹61,340. August to October averaged ₹52,920 a month.'))
      .toBeInTheDocument();
  });

  it('lists every change with its sign, and the rest and the total after them', () => {
    draw();
    expect(screen.getByRole('button', { name: /^Food \+₹4,860$/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /^Travel New in November −₹900$/ })).toBeInTheDocument();
    expect(screen.getByText('Everything else').parentElement).toHaveTextContent('+₹4,460');
    expect(screen.getByText('+₹8,420')).toBeInTheDocument();
  });

  it('opens a category to its reason, who it was, and its payments', async () => {
    const { track } = draw();
    await userEvent.click(screen.getByRole('button', { name: /^Food/ }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_CATEGORY_OPENED');
    expect(screen.getByText('You ordered more often. 14 orders, usually 8.')).toBeInTheDocument();
    expect(screen.getByText('−₹240')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'See payments for Food' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_PAYMENTS_OPENED');
    expect(within(screen.getByText('28 Nov').parentElement!).getByText('₹640')).toBeInTheDocument();
    // Money that came back reads as income, not as a payment.
    expect(within(screen.getByText('20 Nov').parentElement!).getByText('+₹200')).toBeInTheDocument();
    expect(screen.getByText(/The newest 2 of 60\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all in Transactions' }).getAttribute('href')).toContain('c-food');
  });

  it('says so when a category that fell has no payment this month', async () => {
    draw();
    await userEvent.click(screen.getByRole('button', { name: /^Travel/ }));
    expect(screen.getByText('No payments in November.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /payments for Travel/ })).not.toBeInTheDocument();
  });

  it('offers the last whole month while this one is unfinished', async () => {
    const { onMonth } = draw({
      state: 'UNFINISHED', month: '2026-11', comparison: null, fullMonth: '2026-10', fullMonthNote: 'October is your last whole month.',
    });
    await userEvent.click(screen.getByRole('button', { name: 'See October' }));
    expect(onMonth).toHaveBeenCalledWith('2026-10');
  });

  it('shows the first month as dots, each read out as a sentence', () => {
    draw({
      state: 'FIRST', comparison: null, headline: '31 small payments added up to ₹2,480.', headlineReason: null,
      smallPayments: {
        count: 31, total: 2480, headline: '31 small payments added up to ₹2,480.', detail: 'Each was under ₹200.',
        rows: [{ name: 'Tea Point', amount: 880, count: 11 }, { name: 'Metro', amount: 1600, count: 25 }, { name: 'Others', amount: 90, count: null }],
      },
    });
    expect(screen.getByText('Each was under ₹200. In all, ₹61,340 went out.')).toBeInTheDocument();
    expect(screen.getByText('One dot is one payment')).toBeInTheDocument();
    expect(screen.getByText('Tea Point, 11 payments, ₹880')).toBeInTheDocument();
    expect(screen.getByText('Others, ₹90')).toBeInTheDocument();
    // More than twenty is a number, not a row of dots.
    expect(screen.getAllByTestId('dots').map((d) => d.childElementCount)).toEqual([11, 0, 0]);
  });

  it('offers only an import when there is no month at all', async () => {
    const { onImport } = draw({ state: 'EMPTY', month: null, comparison: null, headline: 'Add a statement to see your month.', headlineReason: null });
    expect(screen.queryByRole('link', { name: /Reports/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Import a statement' }));
    expect(onImport).toHaveBeenCalled();
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
  });

  it('does not link an empty month to an empty report', () => {
    draw({ state: 'EMPTY', comparison: null, headline: 'Nothing went out in November.', headlineReason: null });
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('HeadlineWaiting', () => {
  it('announces loading, and offers another try after a failure', async () => {
    const retry = vi.fn();
    const { rerender } = render(<HeadlineWaiting failed={false} onRetry={retry} />);
    expect(screen.getByRole('status', { name: 'Loading your insights' })).toBeInTheDocument();
    rerender(<HeadlineWaiting failed onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your insights.");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
