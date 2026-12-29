import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { QuickSortPanel } from './QuickSortPanel';

vi.mock('../QuickSortCard', () => ({ QuickSortCard: () => <div data-testid="questions" /> }));
vi.mock('../MerchantGroupReviewCard', () => ({ MerchantGroupReviewCard: () => <div data-testid="by-merchant" /> }));
vi.mock('../CounterpartyGroupReviewCard', () => ({ CounterpartyGroupReviewCard: () => <div data-testid="by-person" /> }));
vi.mock('../AskOnceCard', () => ({ AskOnceCard: () => <div data-testid="one-by-one" /> }));

it('asks the questions, keeps every waiting payment one press away, and closes', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<QuickSortPanel waiting={2} onClose={onClose} />);
  expect(screen.getByTestId('questions')).toBeInTheDocument();
  expect(screen.queryByTestId('by-merchant')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'See all waiting payments' }));
  for (const id of ['by-merchant', 'by-person', 'one-by-one']) expect(screen.getByTestId(id)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Hide waiting payments' }));
  expect(screen.queryByTestId('one-by-one')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Close Quick sort' }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('says there is nothing to sort, for a link that came here to sort', () => {
  render(<QuickSortPanel waiting={0} onClose={() => {}} />);
  expect(screen.getByText('No questions right now.')).toBeInTheDocument();
});
