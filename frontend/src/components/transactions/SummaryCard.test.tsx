import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CategoryOption, SummaryBucket, TransactionSummary } from '../../api/endpoints';
import type { LedgerView, Period } from '../../lib/ledgerAddress';
import { SummaryCard } from './SummaryCard';

const categories = ['Food', 'Travel', 'Bills', 'Fun', 'Books', 'Gifts'].map((name, i) => ({ id: `c${i}`, name, icon: 'tag', color: 'blue', isSystem: true })) as CategoryOption[];
const month = (period: string, spending: number, received = 0): SummaryBucket =>
  ({ period, spending, received, count: 1, categories: [{ categoryId: 'c0', spending, count: 1 }] });
const totals = (more: Partial<TransactionSummary> = {}): TransactionSummary => ({
  count: 12, spending: 1250.4, received: 92000, categories: [{ categoryId: 'c0', spending: 1000, count: 8 }, { categoryId: 'c1', spending: 250.4, count: 4 }],
  buckets: [month('2026-09', 500), month('2026-10', 750.4, 92000)], notCounted: { count: 0, waiting: 0, waitingCount: 0 }, friendBills: 0, ...more,
});
const october = totals({ buckets: [month('2026-10-05', 1250), month('2026-10-07', 100, 50), month('2026-10-20', 100)] });

function props(more: Partial<Parameters<typeof SummaryCard>[0]> = {}) {
  return {
    view: { period: { kind: 'all' }, sortOpen: false } as LedgerView, figures: totals(), bars: totals(), categories, onPeriod: vi.fn(), onCategory: vi.fn(),
    onClearFilters: vi.fn(), failed: false, onRetry: vi.fn(), ...more,
  };
}
const show = (more: Parameters<typeof props>[0] = {}) => { const p = props(more); render(<SummaryCard {...p} />); return p; };
const view = (period: Period, more: Partial<LedgerView> = {}): LedgerView => ({ period, sortOpen: false, ...more });
const OCT = view({ kind: 'month', month: '2026-10' });
const figure = (name: string) => screen.getByText(name, { selector: 'dt' }).nextElementSibling;

/** The card with the page's part: the dates it is asked for, and the totals that go with them. */
function Page() {
  const [period, setPeriod] = useState<Period>({ kind: 'all' });
  const data = period.kind === 'all' ? totals() : october;
  return <SummaryCard {...props({ view: view(period), figures: data, bars: data, onPeriod: setPeriod })} />;
}

describe('SummaryCard', () => {
  it('shows the figures in whole rupees, and what they cover', () => {
    show({ accountName: 'Sample Savings', view: view({ kind: 'month', month: '2026-10' }, { accountId: 'x', categoryId: 'c0' }) });
    expect(figure('Spending')).toHaveTextContent('₹1,250');
    expect(figure('Money received')).toHaveTextContent('₹92,000');
    expect(figure('Payments')).toHaveTextContent('12');
    expect(screen.getByText('October 2026, Sample Savings, Food')).toBeInTheDocument();
  });

  it('says when the bars are only the newest 12 months', () => {
    const { unmount } = render(<SummaryCard {...props()} />);
    expect(screen.queryByText('Bars show the newest 12 months.')).not.toBeInTheDocument();
    unmount();
    show({ bars: totals({ buckets: [month('2025-09', 1), month('2026-10', 1)] }) });
    expect(screen.getByText('Bars show the newest 12 months.')).toBeInTheDocument();
  });

  it('goes back one level, from the first button in the card', async () => {
    const { unmount } = render(<SummaryCard {...props()} />);
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument();
    unmount();
    const p = show({ view: view({ kind: 'day', day: '2026-10-05' }), bars: october });
    const back = screen.getByRole('button', { name: 'Back to October 2026' });
    expect(screen.getAllByRole('button')[0]).toBe(back);
    await userEvent.click(back);
    expect(p.onPeriod).toHaveBeenCalledWith({ kind: 'month', month: '2026-10' });
  });

  it('moves focus to Back in a month, and to that month again after going back', async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole('button', { name: /^September 2026/ }));
    expect(screen.getByRole('button', { name: 'Back to All dates' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: /^September 2026/ })).toHaveFocus();
  });

  it('returns to the day after going back from it, and a day keeps focus when it is opened', async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole('button', { name: /^October 2026/ }));
    const day = screen.getByRole('button', { name: '7 October 2026, ₹100 spent, ₹50 received' });
    await userEvent.click(day);
    expect(day).toHaveFocus();
    expect(day).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Back to October 2026' }));
    expect(screen.getByRole('button', { name: /^7 October 2026/ })).toHaveFocus();
    expect(screen.getByRole('button', { name: /^7 October 2026/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('is one Tab stop: arrow keys, Home and End move along the days with something in them', async () => {
    const p = show({ view: OCT, figures: october, bars: october });
    const bars = within(screen.getByRole('group', { name: 'Days. Press one to see only that day' }));
    expect(bars.getAllByRole('button')).toHaveLength(31);
    expect(bars.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const [five, seven, twenty] = ['5', '7', '20'].map((d) => bars.getByRole('button', { name: new RegExp(`^${d} October`) }));
    expect(five).toHaveAccessibleName('5 October 2026, ₹1,250 spent, ₹0 received');
    five.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(seven).toHaveFocus();
    expect(seven).toHaveAttribute('tabindex', '0');
    await userEvent.keyboard('{End}');
    expect(twenty).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(twenty).toHaveFocus();
    await userEvent.keyboard('{Home}{Enter}');
    expect(p.onPeriod).toHaveBeenCalledWith({ kind: 'day', day: '2026-10-05' });
    expect(bars.getByRole('button', { name: /^6 October/ })).toBeDisabled();
  });

  it('goes back to the month when the marked day is pressed again', async () => {
    const p = show({ view: view({ kind: 'day', day: '2026-10-05' }), figures: totals({ spending: 77 }), bars: october });
    expect(figure('Spending')).toHaveTextContent('₹77');
    await userEvent.click(screen.getByRole('button', { name: /^5 October/ }));
    expect(p.onPeriod).toHaveBeenCalledWith({ kind: 'month', month: '2026-10' });
  });

  it('hides money received for money out', () => {
    show({ view: view({ kind: 'all' }, { type: 'EXPENSE' }) });
    expect(screen.queryByText('Money received')).not.toBeInTheDocument();
    expect(figure('Spending')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'October 2026, ₹750 spent' })).toBeInTheDocument();
  });

  it('hides spending and the categories for money in', () => {
    show({ view: view({ kind: 'all' }, { type: 'INCOME' }) });
    expect(screen.queryByText('Spending')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Food/ })).not.toBeInTheDocument();
    expect(figure('Money received')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'October 2026, ₹92,000 received' })).toBeInTheDocument();
  });

  it('shows the top four categories with their share, and the others on demand', async () => {
    const six = [600, 200, 100, 50, 45, 5].map((spending, i) => ({ categoryId: `c${i}`, spending, count: 1 }));
    const p = show({ figures: totals({ categories: six }) });
    const group = within(screen.getByRole('group', { name: 'Where it went. Press a category to see only that' }));
    expect(group.getAllByRole('button').map((b) => b.textContent)).toEqual(['Food₹600 60%', 'Travel₹200 20%', 'Bills₹100 10%', 'Fun₹50 5%', '2 others₹50 5%']);
    await userEvent.click(group.getByRole('button', { name: /2 others/ }));
    expect(group.getByRole('button', { name: /Gifts/ })).toHaveTextContent('₹5 under 1%');
    await userEvent.click(group.getByRole('button', { name: /Travel/ }));
    expect(p.onCategory).toHaveBeenCalledWith('c1');
  });

  it('shows a single other category itself, and one with no category as words only', () => {
    show({ figures: totals({ categories: [['c0', 50], ['c1', 40], [null, 30], ['c3', 20], ['c4', 10]].map(([categoryId, spending]) => ({ categoryId, spending, count: 1 })) as never }) });
    expect(screen.getByRole('button', { name: /Books/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /others/ })).not.toBeInTheDocument();
    expect(screen.getByText('No category')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /No category/ })).not.toBeInTheDocument();
  });

  it('takes the category off when it is pressed again', async () => {
    const p = show({ view: view({ kind: 'all' }, { categoryId: 'c0' }) });
    const food = screen.getByRole('button', { name: /^Food/ });
    expect(food).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(food);
    expect(p.onCategory).toHaveBeenCalledWith(undefined);
  });

  it('explains only what applies to the payments shown', async () => {
    const { unmount } = render(<SummaryCard {...props({ figures: totals({ notCounted: { count: 3, waiting: 4000, waitingCount: 1 }, friendBills: 320 }) })} />);
    expect(screen.queryByText(/is not counted yet/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'What is counted?' }));
    expect(screen.getByRole('button', { name: 'What is counted?' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('₹4,000 received is not counted yet.')).toBeInTheDocument();
    expect(screen.getByText(/^3 payments are listed but not counted/)).toBeInTheDocument();
    expect(screen.getByText(/₹320 is your part of bills friends paid/)).toBeInTheDocument();
    unmount();
    show();
    await userEvent.click(screen.getByRole('button', { name: 'What is counted?' }));
    expect(screen.queryByText(/not counted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/friends paid/)).not.toBeInTheDocument();
    expect(screen.getByText(/^A refund comes off/)).toBeInTheDocument();
  });

  it('shows no figure at all when the totals could not be loaded', async () => {
    const p = show({ figures: undefined, bars: undefined, failed: true });
    for (const name of ['Spending', 'Money received', 'Payments']) expect(figure(name)).toHaveTextContent('—');
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the totals. Try again.");
    await userEvent.click(screen.getByRole('button', { name: 'Try again.' }));
    expect(p.onRetry).toHaveBeenCalled();
  });

  it('shows no figure while they are loading', () => {
    show({ figures: undefined, bars: undefined });
    expect(screen.queryByText(/₹|—/)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Totals' })).toHaveAttribute('aria-busy', 'true');
  });

  it('offers to clear the filters only when one is on', async () => {
    const { unmount } = render(<SummaryCard {...props({ view: OCT })} />);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    unmount();
    const p = show({ view: view({ kind: 'all' }, { status: 'TRANSFER' }) });
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(p.onClearFilters).toHaveBeenCalled();
  });
});
