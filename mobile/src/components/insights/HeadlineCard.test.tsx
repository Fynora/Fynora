import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useNavigation } from '@react-navigation/native';
import { Dimensions, StyleSheet } from 'react-native';
import type { InsightsPage, InsightsStep } from '../../api/endpoints';
import { HeadlineCard, HeadlineWaiting } from './HeadlineCard';

import { trackNavigation } from '../../lib/trackNavigation';

jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));

// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;
beforeEach(() => { navigate.mockClear(); });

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
  const onMonth = jest.fn(); const onImport = jest.fn(); const track = jest.fn();
  render(<HeadlineCard page={page(over)} onMonth={onMonth} onImport={onImport} track={track} />);
  return { onMonth, onImport, track };
}

let dimensions: jest.SpyInstance | undefined;
function textSize(fontScale: number) {
  dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}
afterEach(() => { dimensions?.mockRestore(); dimensions = undefined; });

describe('HeadlineCard', () => {
  it.each([[1, 'row'], [2, 'column']])('at text size %s puts the amounts in a %s, so no word breaks in the middle', (size, direction) => {
    textSize(size);
    draw();
    fireEvent.press(screen.getByRole('button', { name: 'Food, +₹4,860' }));
    for (const line of [screen.getByTestId('step-total'), ...screen.getAllByTestId('step-payee')]) {
      expect(StyleSheet.flatten(line.props.style).flexDirection).toBe(direction);
    }
  });

  it('stops every amount growing before it is wider than a small phone', () => {
    draw();
    fireEvent.press(screen.getByRole('button', { name: 'Food, +₹4,860' }));
    fireEvent.press(screen.getByRole('button', { name: 'See payments for Food' }));
    const amounts = screen.getAllByText(/^[+−]?₹[\d,]+$/);
    expect(amounts.length).toBeGreaterThanOrEqual(8);
    for (const amount of amounts) expect(amount.props.maxFontSizeMultiplier).toBe(2);
  });

  it('says the month in one sentence with its reason, and what it is compared with', () => {
    draw();
    expect(screen.getByRole('header', { name: 'November cost ₹8,420 more than usual. Most of it was food.' })).toBeOnTheScreen();
    expect(screen.getByText('₹61,340 went out in November. August to October averaged ₹52,920 a month.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'See November in Reports' }));
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'Reports', params: { month: '2026-11', nonce: expect.any(Number) }, initial: false });
    expect(trackNavigation).toHaveBeenCalledWith('reports', 'contextual');
  });

  it('names one earlier month as itself, not as an average', () => {
    const c = page().comparison!;
    draw({ state: 'COMPARE_ONE', comparison: { ...c, months: ['2026-10'], averageLabel: 'October' } });
    expect(screen.getByText('₹61,340 went out in November. October was ₹52,920.')).toBeOnTheScreen();
  });

  it('explains card bills left out, with the figure compared when it differs from the total', () => {
    const c = page().comparison!;
    draw({ total: 70000, comparison: { ...c, cardBillsNote: 'Card bills are not compared.' } });
    expect(screen.getByText('₹70,000 went out in November. Card bills are not compared. Without them it was ₹61,340. August to October averaged ₹52,920 a month.'))
      .toBeOnTheScreen();
  });

  it('lists every change with its sign, and the rest and the total after them', () => {
    draw();
    expect(screen.getByRole('button', { name: 'Food, +₹4,860' })).toBeCollapsed();
    expect(screen.getByRole('button', { name: 'Travel, New in November, −₹900' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Everything else, +₹4,460')).toBeOnTheScreen();
    expect(screen.getByLabelText('November, +₹8,420')).toBeOnTheScreen();
  });

  it('leaves out "Everything else" when it rounds to nothing', () => {
    draw({ comparison: { ...page().comparison!, everythingElse: 0.4 } });
    expect(screen.queryByText('Everything else')).toBeNull();
  });

  it('draws every bar where the one before it ended, inside its track', () => {
    draw({ comparison: { ...page().comparison!, steps: [{ ...food, change: 800 }, { ...travel, change: -500 }], everythingElse: 200 } });
    const bars = screen.getAllByTestId('step-bar');
    expect(bars.map((b) => StyleSheet.flatten(b.props.style).left)).toEqual(['0%', '37.5%', '37.5%']);
  });

  it('opens a category to its reason, who it was, and its payments', () => {
    const { track } = draw();
    fireEvent.press(screen.getByRole('button', { name: /^Food/ }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_CATEGORY_OPENED');
    expect(screen.getByText('You ordered more often. 14 orders, usually 8.')).toBeOnTheScreen();
    expect(screen.getByText('−₹240')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'See payments for Food' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_PAYMENTS_OPENED');
    const [paid, back] = screen.getAllByTestId('payment-line');
    expect(within(paid).getByText('₹640')).toBeOnTheScreen();
    // Money that came back reads as income, not as a payment.
    expect(within(back).getByText('+₹200')).toBeOnTheScreen();
    expect(screen.getByText('The newest 2 of 60.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'See all in Transactions' }));
    expect(navigate).toHaveBeenCalledWith('Transactions', {
      filters: expect.objectContaining({ categoryId: 'c-food', dateFrom: '2026-11-01', dateTo: '2026-11-30' }),
    });
  });

  it('says so when a category that fell has no payment this month', () => {
    draw();
    fireEvent.press(screen.getByRole('button', { name: /^Travel/ }));
    expect(screen.getByText('No payments in November.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /payments for Travel/ })).toBeNull();
  });

  it('offers the last whole month while this one is unfinished', () => {
    const { onMonth } = draw({
      state: 'UNFINISHED', month: '2026-11', comparison: null, fullMonth: '2026-10', fullMonthNote: 'October is your last whole month.',
    });
    fireEvent.press(screen.getByRole('button', { name: 'See October' }));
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
    expect(screen.getByText('Each was under ₹200. In all, ₹61,340 went out.')).toBeOnTheScreen();
    expect(screen.getByText('One dot is one payment')).toBeOnTheScreen();
    expect(screen.getByLabelText('Tea Point, 11 payments, ₹880')).toBeOnTheScreen();
    expect(screen.getByLabelText('Others, ₹90')).toBeOnTheScreen();
    // More than twenty is a number, not a row of dots.
    expect(screen.getAllByTestId('dots').map((d) => d.children.length)).toEqual([11]);
  });

  it('offers only an import when there is no month at all', () => {
    const { onImport } = draw({ state: 'EMPTY', month: null, comparison: null, headline: 'Add a statement to see your month.', headlineReason: null });
    expect(screen.queryByRole('button', { name: /Reports/ })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Import a statement' }));
    expect(onImport).toHaveBeenCalled();
  });

  it('does not link an empty month to an empty report', () => {
    draw({ state: 'EMPTY', comparison: null, headline: 'Nothing went out in November.', headlineReason: null });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('HeadlineWaiting', () => {
  it('announces loading, and offers another try after a failure', () => {
    const retry = jest.fn();
    const { rerender } = render(<HeadlineWaiting failed={false} onRetry={retry} />);
    expect(screen.getByLabelText('Loading your insights')).toBeOnTheScreen();
    rerender(<HeadlineWaiting failed onRetry={retry} />);
    expect(screen.getByText("We couldn't load your insights.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
