import { fireEvent, render, screen as view, within } from '@testing-library/react-native';
import type { CategoryOption, SummaryBucket, TransactionSummary } from '../../api/endpoints';
import type { LedgerView, Period } from '../../lib/ledgerView';
import { someTotals } from '../../test/ledgerData';
import { CountedFace } from './CountedFace';
import { chartOf } from './chart';
import { SummaryCard } from './SummaryCard';
import type { LedgerTotals } from './useLedgerTotals';

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true, default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockFontScale }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const categories = ['Food', 'Travel', 'Bills', 'Fun', 'Books', 'Gifts', 'Pets'].map((name, i) => ({ id: `c${i}`, name, icon: 'tag', color: 'blue', isSystem: true })) as CategoryOption[];
const spentIn = (...amounts: number[]) => amounts.map((spending, i) => ({ categoryId: `c${i}`, spending, count: 1 }));
const on = (period: string, spending: number, received = 0): SummaryBucket => ({ period, spending, received, count: 1, categories: [{ categoryId: 'c0', spending, count: 1 }] });
const year = someTotals({ count: 42, categories: spentIn(30000, 18210), buckets: [on('2026-11', 500), on('2026-12', 750, 92000)] });
const december = someTotals({ count: 9, categories: spentIn(379), buckets: [on('2026-12-03', 100), on('2026-12-25', 379, 92000), on('2026-12-30', 20)] });

const loaded = (figures?: TransactionSummary, over: Partial<LedgerTotals> = {}) => ({ figures, bars: figures, failed: false, retry: jest.fn(), ...over }) as unknown as LedgerTotals;
const shown = (period: Period, more: Partial<LedgerView> = {}): LedgerView => ({ period, sortOpen: false, ...more });
const ALL = shown({ kind: 'all' });
const DAY = shown({ kind: 'day', day: '2026-12-25' });

function show(over: Partial<Parameters<typeof SummaryCard>[0]> = {}) {
  const props = {
    view: ALL, totals: loaded(year), categories, onPeriod: jest.fn(), onOpenDates: jest.fn(), onCategory: jest.fn(), onMoreCategories: jest.fn(), onExplain: jest.fn(), ...over,
  };
  render(<SummaryCard {...props} />);
  return props;
}
const press = (name: string | RegExp) => fireEvent.press(view.getByRole('button', { name }));

beforeEach(() => { mockFontScale = 1; });

describe('the figures', () => {
  it('shows what was spent, and what was received beside it', () => {
    show();
    expect(view.getByText('₹48,210 spent')).toBeOnTheScreen();
    expect(view.getByLabelText('Received ₹92,000')).toBeOnTheScreen();
    expect(view.getByText('42 payments')).toBeOnTheScreen();
  });

  it('keeps the sign of spending below zero', () => {
    show({ totals: loaded(someTotals({ spending: -500 })) });
    expect(view.getByText('-₹500 spent')).toBeOnTheScreen();
  });

  it('says 1 payment', () => {
    show({ totals: loaded(someTotals({ count: 1 })) });
    expect(view.getByText('1 payment')).toBeOnTheScreen();
  });

  it('shows only what was received for money in', () => {
    show({ view: shown({ kind: 'all' }, { type: 'INCOME' }) });
    expect(view.getByText('₹92,000 received')).toBeOnTheScreen();
    expect(view.queryByText(/spent/)).toBeNull();
    expect(view.queryByRole('button', { name: /Food/ })).toBeNull();
  });

  it('shows only what was spent for money out', () => {
    show({ view: shown({ kind: 'all' }, { type: 'EXPENSE' }) });
    expect(view.getByText('₹48,210 spent')).toBeOnTheScreen();
    expect(view.queryByText(/received/i)).toBeNull();
  });

  it('shows no figure at all while they load', () => {
    show({ totals: loaded() });
    expect(view.getByLabelText('Loading the totals')).toBeOnTheScreen();
    expect(view.queryByText(/₹|payment/)).toBeNull();
    expect(view.queryByTestId('summary-bars')).toBeNull();
  });

  it('shows no figure at all when they failed, and a way to ask again', () => {
    const { totals } = show({ totals: loaded(undefined, { failed: true }) });
    expect(view.queryByText(/₹|payment/)).toBeNull();
    press("Couldn't load the totals. Try again.");
    expect(totals.retry).toHaveBeenCalledTimes(1);
    expect(view.queryByLabelText('Loading the totals')).toBeNull();
  });

  it('keeps the figures when only the bars failed', () => {
    show({ totals: loaded(year, { bars: undefined, failed: true }) });
    expect(view.getByText('₹48,210 spent')).toBeOnTheScreen();
    expect(view.getByText("Couldn't load the totals. Try again.")).toBeOnTheScreen();
  });

  it('puts one under the other at the biggest text', () => {
    show();
    expect(view.getByTestId('summary-figures')).toHaveStyle({ flexDirection: 'row' });
    view.unmount();
    mockFontScale = 1.6;
    show();
    expect(view.getByTestId('summary-figures')).toHaveStyle({ flexDirection: 'column' });
  });
});

// Seen on a phone at the largest text: "All dates" broke inside a word, and the money received ran off the card.
describe('at the biggest text', () => {
  beforeEach(() => { mockFontScale = 3.1; show(); });

  it('gives the number of payments a line of its own, so the dates have the width', () => {
    expect(within(view.getByTestId('summary-dates')).queryByText('42 payments')).toBeNull();
    expect(view.getByText('42 payments')).toBeOnTheScreen();
    expect(view.getByText('All dates').props.maxFontSizeMultiplier).toBe(2);
  });

  it('keeps each amount whole', () => {
    expect(view.getByText('₹48,210 spent').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
    expect(view.getByText('₹92,000').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
  });
});

describe('the dates', () => {
  it('names them, and opens the choice of others', () => {
    const { onOpenDates } = show();
    expect(view.queryByRole('button', { name: /^Back to/ })).toBeNull();
    press('All dates. Choose dates');
    expect(onOpenDates).toHaveBeenCalled();
  });

  it.each<[Period, string, Period]>([
    [{ kind: 'day', day: '2026-12-25' }, 'Back to December 2026', { kind: 'month', month: '2026-12' }],
    [{ kind: 'month', month: '2026-12' }, 'Back to All dates', { kind: 'all' }],
    [{ kind: 'range', from: '2026-12-02' }, 'Back to All dates', { kind: 'all' }],
  ])('goes up one from %j', (period, label, to) => {
    const { onPeriod } = show({ view: shown(period) });
    press(label);
    expect(onPeriod).toHaveBeenCalledWith(to);
  });

  it('opens a month from its bar, and a day from its own', () => {
    const { onPeriod } = show();
    const open = () => fireEvent(view.getByTestId('summary-bars'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    open();
    expect(onPeriod).toHaveBeenCalledWith({ kind: 'month', month: '2026-11' });
    view.unmount();
    const day = show({ view: DAY, totals: loaded(december) });
    open();
    expect(day.onPeriod).toHaveBeenCalledWith({ kind: 'month', month: '2026-12' });
  });

  it('steps to the next day with payments, and stops at the ends', () => {
    const { onPeriod } = show({ view: DAY, totals: loaded(december) });
    press('Next day');
    expect(onPeriod).toHaveBeenLastCalledWith({ kind: 'day', day: '2026-12-30' });
    press('Day before');
    expect(onPeriod).toHaveBeenLastCalledWith({ kind: 'day', day: '2026-12-03' });
    view.unmount();
    show({ view: shown({ kind: 'day', day: '2026-12-30' }), totals: loaded(december) });
    expect(view.getByRole('button', { name: 'Next day' })).toBeDisabled();
    expect(view.getByRole('button', { name: 'Day before' })).toBeEnabled();
  });

  it('steps from a day that has none', () => {
    const { onPeriod } = show({ view: shown({ kind: 'day', day: '2026-12-10' }), totals: loaded(december) });
    press('Next day');
    expect(onPeriod).toHaveBeenLastCalledWith({ kind: 'day', day: '2026-12-25' });
  });

  it('has no arrows off a day', () => {
    show();
    expect(view.queryByRole('button', { name: 'Next day' })).toBeNull();
  });
});

describe('the categories', () => {
  const seven = someTotals({ spending: 1000, categories: spentIn(600, 200, 100, 50, 30, 15, 5) });

  it('shows the top four with their share, then how many more', () => {
    const { onMoreCategories } = show({ totals: loaded(seven) });
    for (const name of ['Food, ₹600, 60%', 'Travel, ₹200, 20%', 'Bills, ₹100, 10%', 'Fun, ₹50, 5%']) expect(view.getByRole('button', { name })).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: /Books/ })).toBeNull();
    fireEvent.press(view.getByText('3 more'));
    expect(onMoreCategories).toHaveBeenCalled();
  });

  it('shows a fifth itself', () => {
    show({ totals: loaded(someTotals({ spending: 1000, categories: spentIn(600, 200, 100, 95, 5) })) });
    expect(view.getByRole('button', { name: 'Books, ₹5, under 1%' })).toBeOnTheScreen();
    expect(view.queryByText(/more/)).toBeNull();
  });

  it('leaves the share out when refunds took everything off', () => {
    show({ totals: loaded(someTotals({ spending: 0, categories: spentIn(600, -600) })) });
    expect(view.getByRole('button', { name: 'Food, ₹600' })).toBeOnTheScreen();
    expect(view.queryByText(/%/)).toBeNull();
  });

  it('filters by one, and takes it off when it is pressed again', () => {
    const { onCategory } = show();
    press(/^Food/);
    expect(onCategory).toHaveBeenCalledWith('c0');
    view.unmount();
    const again = show({ view: shown({ kind: 'all' }, { categoryId: 'c0' }) });
    expect(view.getByRole('button', { name: /^Food/ })).toBeSelected();
    press(/^Food/);
    expect(again.onCategory).toHaveBeenCalledWith(undefined);
  });

  it('has no button for payments with no category', () => {
    show({ totals: loaded(someTotals({ categories: [{ categoryId: null, spending: 50, count: 1 }] })) });
    expect(view.getByText('No category')).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: /No category/ })).toBeNull();
  });
});

describe('what is counted', () => {
  const explain = (figures: TransactionSummary | undefined, v: LedgerView = ALL) => render(<CountedFace figures={figures} chart={chartOf(v, figures)} />);

  it('is opened from the card', () => {
    const { onExplain } = show();
    press('What is counted?');
    expect(onExplain).toHaveBeenCalled();
  });

  it('says everything that applies', () => {
    explain(someTotals({
      notCounted: { count: 3, waiting: 4000, waitingCount: 1 }, friendBills: 320, categories: spentIn(9, 8, 7, 6, 5),
      buckets: [{ ...on('2025-10', 90, 5), categories: spentIn(9, 8, 7, 6, 5) }, on('2026-12', 1000)],
    }));
    for (const words of [
      /^3 payments are listed but not counted: transfers between your own accounts,/, /^A refund comes off the purchase/, 'A shared bill counts only your share.',
      '₹4,000 received is not counted yet.', '₹320 is your part of bills friends paid. No payment in the list shows it.', 'Bars show the newest 12 months.',
    ]) expect(view.getByText(words)).toBeOnTheScreen();
  });

  it('says what the drawing means only when it is drawn', () => {
    const grey = { ...on('2026-12', 90, 5), categories: spentIn(9, 8, 7, 6, 5) };
    explain(someTotals({ categories: spentIn(9, 8, 7, 6, 5), buckets: [on('2026-11', 10), grey, on('2026-10', 1)].sort((a, b) => (a.period < b.period ? -1 : 1)) }));
    expect(view.getByText('The grey part of a bar is your other categories.')).toBeOnTheScreen();
    expect(view.getByText('A green dot marks a month money came in.')).toBeOnTheScreen();
    expect(view.getByText('A bar with a gap near the top is taller than shown.')).toBeOnTheScreen();
    view.unmount();
    explain(someTotals({ categories: spentIn(9), buckets: [on('2026-11', 10), on('2026-12', 11)] }));
    expect(view.queryByText(/grey|green dot|gap|newest 12|not counted|friends/)).toBeNull();
  });

  it('leaves spending out for money in', () => {
    explain(someTotals({ friendBills: 320 }), shown({ kind: 'all' }, { type: 'INCOME' }));
    expect(view.queryByText(/shared bill|friends paid/)).toBeNull();
    expect(view.getByText(/^A refund comes off/)).toBeOnTheScreen();
  });

  it('still says the rules when the totals failed', () => {
    explain(undefined);
    expect(view.getByText('A shared bill counts only your share.')).toBeOnTheScreen();
  });
});
