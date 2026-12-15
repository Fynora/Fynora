import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../../context/ThemeContext';
import type { Transaction } from '../../types';
import { MonthTransactions } from './MonthTransactions';

const txn = (over: Partial<Transaction>): Transaction => ({
  id: 't1', type: 'EXPENSE', amount: 420, date: '2026-11-30', description: 'Corner Cafe', merchant: 'corner cafe', categoryId: 'c1', ...over,
} as Transaction);
const categories = [{ id: 'c1', name: 'Dining', icon: 'utensils', color: 'red' }, { id: 'c2', name: 'Salary', icon: 'tag', color: 'green' }] as never;

function show(over: Partial<Parameters<typeof MonthTransactions>[0]> = {}) {
  const retry = vi.fn();
  render(<ThemeProvider><MemoryRouter><MonthTransactions month="2026-11" categories={categories} rows={[
    txn({}), txn({ id: 't2', type: 'INCOME', amount: 145000, description: 'Salary', merchant: 'salary', categoryId: 'c2' }),
  ]} status="ready" retry={retry} {...over} /></MemoryRouter></ThemeProvider>);
  return retry;
}

describe('MonthTransactions', () => {
  it('names the month, and each payment with its category, day and signed amount', () => {
    show();
    expect(screen.getByRole('heading', { name: "November's transactions" })).toBeInTheDocument();
    const [cafe, salary] = screen.getAllByRole('listitem');
    expect(cafe).toHaveTextContent('Corner Cafe');
    expect(cafe).toHaveTextContent('Dining, 30 Nov');
    expect(within(cafe).getByText('-₹420')).toHaveClass('text-danger');
    expect(within(salary).getByText('+₹1,45,000')).toHaveClass('text-success');
  });

  it('opens the same month in Transactions, and what is coming up in Insights', () => {
    show();
    expect(screen.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/app/transactions?from=2026-11-01&to=2026-11-30');
    expect(screen.getByRole('link', { name: 'See upcoming payments' })).toHaveAttribute('href', '/app/insights#coming-up');
  });

  it('says when a month has none', () => {
    show({ rows: [] });
    expect(screen.getByText('No transactions in November.')).toBeInTheDocument();
  });

  it('never shows an empty month for one that is loading or could not be loaded', async () => {
    show({ rows: undefined, status: 'loading' });
    expect(screen.queryByText('No transactions in November.')).toBeNull();
    cleanup();
    const retry = show({ rows: undefined, status: 'failed' });
    expect(screen.getByText("We couldn't load these transactions.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
