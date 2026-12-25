import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RecurringItem } from '../../api/endpoints';
import { comingUp, paidRegularly } from '../../lib/insightsFeed';
import { StillToGoOut } from './StillToGoOut';

const TODAY = '2026-12-10';
// Every name and amount here is invented.
const item = (over: Partial<RecurringItem> = {}): RecurringItem => ({
  merchant: 'sample tv', label: 'Monthly', averageAmount: 649, occurrences: 4, lastDate: '2026-11-20', nextEstimate: '2026-12-20', ...over,
});
const rent = item({ merchant: 'sample owner', averageAmount: 36000, yourShare: 9000, sharedWith: 3, nextEstimate: '2026-12-05' });

function draw(items: RecurringItem[], over: Partial<Parameters<typeof StillToGoOut>[0]> = {}) {
  const on = { onConfirm: vi.fn(), onDismiss: vi.fn(), onRetry: vi.fn() };
  render(
    <StillToGoOut
      status="ready" upcoming={comingUp(items, TODAY)} regular={paidRegularly(items)} today={TODAY}
      latestStatementEnd="2026-11-30" confirmed={new Set()} {...on} {...over}
    />,
  );
  return on;
}

describe('StillToGoOut', () => {
  it('sums only what is ahead, and puts dates already past last, as maybe paid', () => {
    draw([rent, item()]);
    expect(screen.getByText('Going by past payments, about ₹649 before the end of December.')).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('sample tvAround 20 Dec₹649');
    expect(rows[1]).toHaveTextContent('sample ownerExpected around 5 Dec, may already be paid₹36,000');
    expect(screen.getByText('Your latest statement ends 30 Nov. Add a newer one to see which were paid.')).toBeInTheDocument();
  });

  it('gives no sum when every date is past', () => {
    draw([rent], { latestStatementEnd: null });
    expect(screen.queryByText(/before the end of/)).not.toBeInTheDocument();
    expect(screen.getByText('Add your latest statements to see which were paid.')).toBeInTheDocument();
  });

  it('shows five, and opens the whole list of regular payments with their answers', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => item({ merchant: `payee ${i}`, nextEstimate: `2026-12-1${i + 1}` }));
    const { onConfirm, onDismiss } = draw(seven, { confirmed: new Set(['payee 1']) });
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('7 regular payments, ₹4,543 a month')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'See all regular payments' }));
    const all = screen.getByRole('list', { name: 'Regular payments' });
    expect(within(all).getAllByRole('listitem')).toHaveLength(7);
    await userEvent.click(within(all).getByRole('button', { name: 'Confirm payee 0 as recurring' }));
    expect(onConfirm).toHaveBeenCalledWith('payee 0');
    expect(within(all).getByRole('button', { name: 'payee 1 confirmed as recurring' })).toBeDisabled();
    await userEvent.click(within(all).getByRole('button', { name: 'Not recurring: dismiss payee 2' }));
    expect(onDismiss).toHaveBeenCalledWith('payee 2');
    await userEvent.click(screen.getByRole('button', { name: 'Hide regular payments' }));
    expect(screen.queryByRole('list', { name: 'Regular payments' })).not.toBeInTheDocument();
  });

  it("lists a shared bill at the user's share, and marks a payment that went up", () => {
    draw([rent, item({ latestAmount: 749 })], { startOpen: true });
    const all = within(screen.getByRole('list', { name: 'Regular payments' }));
    expect(all.getByText('Monthly, your share of ₹36,000, split with 3')).toBeInTheDocument();
    expect(all.getByText('₹9,000')).toBeInTheDocument();
    expect(all.getByText('Monthly, seen 4 times, latest payment went up')).toBeInTheDocument();
    expect(screen.getByText('2 regular payments, ₹9,649 a month')).toBeInTheDocument();
  });

  it('is not there with nothing repeating or while loading, and offers another try after a failure', async () => {
    draw([]);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    draw([], { status: 'loading' });
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    const { onRetry } = draw([], { status: 'error' });
    expect(screen.getByText("We couldn't load your repeating payments.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
