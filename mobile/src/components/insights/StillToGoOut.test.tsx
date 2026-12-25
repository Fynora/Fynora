import { fireEvent, render, screen, within } from '@testing-library/react-native';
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
  const on = { onDismiss: jest.fn(), onRetry: jest.fn() };
  render(
    <StillToGoOut
      status="ready" upcoming={comingUp(items, TODAY)} regular={paidRegularly(items)} today={TODAY}
      latestStatementEnd="2026-11-30" {...on} {...over}
    />,
  );
  return on;
}

describe('StillToGoOut', () => {
  it('sums only what is ahead, and puts dates already past last, as maybe paid', () => {
    draw([rent, item()]);
    expect(screen.getByText('Going by past payments, about ₹649 before the end of December.')).toBeOnTheScreen();
    const rows = screen.getAllByTestId('upcoming');
    expect(within(rows[0]).getByText('sample tv')).toBeOnTheScreen();
    expect(within(rows[0]).getByText('Around 20 Dec')).toBeOnTheScreen();
    expect(within(rows[1]).getByText('Expected around 5 Dec, may already be paid')).toBeOnTheScreen();
    // The whole bill: that is what leaves the account.
    expect(within(rows[1]).getByText('₹36,000')).toBeOnTheScreen();
    expect(screen.getByText('Your latest statement ends 30 Nov. Add a newer one to see which were paid.')).toBeOnTheScreen();
  });

  it('stops every amount growing before it is wider than a small phone', () => {
    draw([rent, item()]);
    fireEvent.press(screen.getByRole('button', { name: 'See all regular payments' }));
    const amounts = screen.getAllByText(/^₹[\d,]+$/);
    expect(amounts).toHaveLength(4);
    for (const amount of amounts) expect(amount.props.maxFontSizeMultiplier).toBe(2);
  });

  it('gives no sum when every date is past', () => {
    draw([rent], { latestStatementEnd: null });
    expect(screen.queryByText(/before the end of/)).toBeNull();
    expect(screen.getByText('Add your latest statements to see which were paid.')).toBeOnTheScreen();
  });

  it('shows five, and opens the whole list of regular payments', () => {
    const seven = Array.from({ length: 7 }, (_, i) => item({ merchant: `payee ${i}`, nextEstimate: `2026-12-1${i + 1}` }));
    const { onDismiss } = draw(seven);
    expect(screen.getAllByTestId('upcoming')).toHaveLength(5);
    expect(screen.getByText('7 regular payments, ₹4,543 a month')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'See all regular payments' }));
    expect(screen.getAllByTestId('regular')).toHaveLength(7);
    fireEvent.press(screen.getByRole('button', { name: 'Not recurring: dismiss payee 2' }));
    expect(onDismiss).toHaveBeenCalledWith('payee 2');
    fireEvent.press(screen.getByRole('button', { name: 'Hide regular payments' }));
    expect(screen.queryByTestId('regular')).toBeNull();
  });

  it("lists a shared bill at the user's share, and marks a payment that went up", () => {
    draw([rent, item({ latestAmount: 749 })]);
    fireEvent.press(screen.getByRole('button', { name: 'See all regular payments' }));
    expect(screen.getByText('Monthly, your share of ₹36,000, split with 3')).toBeOnTheScreen();
    expect(screen.getByText('₹9,000')).toBeOnTheScreen();
    expect(screen.getByText('Monthly, seen 4 times, latest payment went up')).toBeOnTheScreen();
    expect(screen.getByText('2 regular payments, ₹9,649 a month')).toBeOnTheScreen();
  });

  it('is not there with nothing repeating or while loading, and offers another try after a failure', () => {
    draw([]);
    expect(screen.queryByRole('header')).toBeNull();
    draw([], { status: 'loading' });
    expect(screen.queryByRole('header')).toBeNull();
    const { onRetry } = draw([], { status: 'error' });
    expect(screen.getByText("We couldn't load your repeating payments.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
