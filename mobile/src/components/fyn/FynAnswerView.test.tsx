import { AccessibilityInfo, Dimensions } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { answer, card, cardRow } from '../../test/fynData';
import { FynAnswerView } from './FynAnswerView';

const onImport = jest.fn();
const show = (over: Parameters<typeof answer>[0] = {}, today = '2026-12-25') =>
  render(<FynAnswerView answer={answer(over)} today={today} onImport={onImport} />);
/** Each row as a screen reader says it. */
const rows = () => screen.queryAllByTestId('fyn-row').map((r) => r.props.accessibilityLabel);

// The test runner's own text size is a large one.
function textSize(fontScale: number) {
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 812, scale: 3, fontScale });
}
beforeEach(() => { jest.clearAllMocks(); textSize(1); });
afterAll(() => jest.restoreAllMocks());

describe('FynAnswerView', () => {
  it('says the sentence, then its rows and total', () => {
    show();
    expect(screen.getByText('You spent ₹26,750 in November 2026.')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Spending in November 2026' })).toBeOnTheScreen();
    expect(rows()).toEqual(['Rent, 1 payment, ₹18,000', 'Food & Dining, 21 payments, ₹9,650', 'Refunds, 1 payment, +₹900', 'Total, ₹26,750']);
    expect(screen.getAllByTestId('fyn-bar')).toHaveLength(3);
  });

  it('folds after eight rows, and keeps the total the server gave', () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    show({ cards: [card({ rows: Array.from({ length: 11 }, (_, i) => cardRow(`Category ${i + 1}`, 1100 - i)), total: cardRow('Total', 99999) })] });
    expect(rows()).toHaveLength(9);
    expect(rows()[8]).toBe('Total, ₹99,999');
    fireEvent.press(screen.getByRole('button', { name: 'Show all 11' }));
    expect(rows()).toHaveLength(12);
    expect(screen.queryByRole('button', { name: /show all/i })).toBeNull();
    expect(announce).toHaveBeenCalledWith('3 more shown');
  });

  it('shows nine rows whole when folding would hide only one', () => {
    show({ cards: [card({ rows: Array.from({ length: 9 }, (_, i) => cardRow(`C${i}`, 9)), total: null })] });
    expect(rows()).toHaveLength(9);
  });

  const threeMonths = [cardRow('October 2026', null, { partial: true }), cardRow('November 2026', 6440), cardRow('December 2026', 0, { partial: true })];
  it('draws months as columns, each read as its month and amount', () => {
    show({ cards: [card({ shape: 'MONTHS', rows: [cardRow('Sample Cabs', 6440)], months: threeMonths, total: null })] });
    expect(screen.getAllByTestId('fyn-month').map((m) => m.props.accessibilityLabel)).toEqual([
      'October 2026: not known', 'November 2026: ₹6,440', 'December 2026: ₹0, part of the month',
    ]);
    expect(rows()).toEqual(['Sample Cabs, ₹6,440']);
  });

  it('draws them as rows at large text, where columns would not fit', () => {
    textSize(2);
    show({ cards: [card({ shape: 'MONTHS', rows: [], months: threeMonths, total: null })] });
    expect(screen.queryByTestId('fyn-month')).toBeNull();
    expect(rows()).toEqual(['October 2026, not known', 'November 2026, ₹6,440', 'December 2026, part of the month, ₹0']);
  });

  it('draws more than six months as rows', () => {
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July'].map((m, i) => cardRow(`${m} 2026`, i === 0 ? null : 100 * i));
    show({ cards: [card({ shape: 'MONTHS', rows: [], months, total: null })] });
    expect(rows()).toHaveLength(7);
    expect(screen.getByText('Not known')).toBeOnTheScreen();
  });

  it('shows what is missing and a way to add it', () => {
    show({ note: 'Your card statement stops at 8 December, so the real figures may be higher.', offerStatement: true });
    expect(screen.getByText(/stops at 8 December/)).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Add statement' }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it('leaves out a card in a shape it does not know, and still says what is missing', () => {
    show({ cards: [card({ shape: 'PIE' })], note: '5 to 12 November is missing.' });
    expect(screen.queryByRole('header')).toBeNull();
    expect(screen.getByText('You spent ₹26,750 in November 2026.')).toBeOnTheScreen();
    expect(screen.getByText('5 to 12 November is missing.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add statement' })).toBeNull();
  });

  it('shows notes on the figures, and the day of an old answer', () => {
    show({ cards: [card({ notes: ['₹900 that came back is taken off the total.'] })] }, '2026-12-27');
    expect(screen.getByText('₹900 that came back is taken off the total.')).toBeOnTheScreen();
    expect(screen.getByText('As of 25 December')).toBeOnTheScreen();
  });
});
