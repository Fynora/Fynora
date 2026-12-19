import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SampleTransactions } from './SampleTransactions';

describe('SampleTransactions', () => {
  it('shows the four sorted sample transactions', () => {
    render(<SampleTransactions />);
    expect(screen.getByText('4 transactions found')).toBeInTheDocument();
    expect(screen.getByText('Categorized')).toBeInTheDocument();
    for (const text of [
      'Amazon Pay', 'Shopping', '−₹2,450.00',
      'Swiggy Bangalore', 'Food', '−₹860.00',
      'Salary credit', 'Income', '+₹1,24,500.00',
      'Netflix subscription', 'Subscriptions', '−₹649.00',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });
});
