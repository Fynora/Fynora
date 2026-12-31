import { Dimensions, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen as view } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import type { MonthBar } from '../../lib/accountMonths';
import { BalanceChart } from './BalanceChart';

const onImport = jest.fn();
const bar = (month: string, value: number | null, over: Partial<MonthBar> = {}): MonthBar => ({ month, value, statement: value !== null, ...over });
const show = (bars: MonthBar[], over: { card?: boolean; onImport?: (() => void) | null } = {}) =>
  render(<BalanceChart bars={bars} card={false} onImport={onImport} {...over} />);
const four = [bar('2026-08', 100), bar('2026-09', null), bar('2026-10', 300.5), bar('2026-11', 200)];

const hidden = { includeHiddenElements: true };
const column = (month: string) => view.getByTestId(`month-${month}`, hidden);
const press = (month: string) => fireEvent.press(column(month));
const mark = (month: string) => StyleSheet.flatten(view.getByTestId(`bar-${month}`, hidden).props.style);
const said = () => view.getByTestId('chart-said');
const chart = () => view.getByTestId('balance-chart');
const step = (actionName: 'increment' | 'decrement') => fireEvent(chart(), 'accessibilityAction', { nativeEvent: { actionName } });
const spoken = () => chart().props.accessibilityValue.text;

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

it('is not drawn under three known months', () => {
  show([bar('2026-09', 100), bar('2026-10', null), bar('2026-11', 200)]);
  expect(view.toJSON()).toBeNull();
});

it('starts on the newest known month, and gives the figure of the one pressed', () => {
  show([...four, bar('2026-12', null)]);
  expect(view.getByRole('header', { name: 'Balance at the end of each statement, 2026' })).toBeOnTheScreen();
  expect(said()).toHaveTextContent('Statement ending in November ₹200.00');
  press('2026-10');
  expect(said()).toHaveTextContent('Statement ending in October ₹300.50');
  press('2026-10');
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
});

it('keeps an amount whole at big text', () => {
  show(four);
  expect(view.getByText('₹200.00').props.maxFontSizeMultiplier).toBe(AMOUNT_MAX_SCALE);
});

it('names the years when there are two', () => {
  show([bar('2025-12', 1), bar('2026-01', 2), bar('2026-02', 3)]);
  expect(view.getByRole('header', { name: 'Balance at the end of each statement, 2025 to 2026' })).toBeOnTheScreen();
  expect(said()).toHaveTextContent('Statement ending in February 2026 ₹3.00');
});

it("says what a card's bars are", () => {
  show(four, { card: true });
  expect(view.getByRole('header', { name: 'Total due on each statement, 2026' })).toBeOnTheScreen();
});

it('offers the import for a month with no statement, unless statements are not how this account gets its balance', () => {
  show(four);
  expect(view.queryByRole('button', { name: 'Import it' })).toBeNull();
  press('2026-09');
  expect(said()).toHaveTextContent('No statement ends in September.');
  fireEvent.press(view.getByRole('button', { name: 'Import it' }));
  expect(onImport).toHaveBeenCalledTimes(1);
  view.rerender(<BalanceChart bars={four} card={false} onImport={null} />);
  expect(said()).toHaveTextContent('No statement ends in September.');
  expect(view.queryByRole('button', { name: 'Import it' })).toBeNull();
});

it('does not call a month missing when it is inside a longer statement, or when its statement printed no balance', () => {
  show([bar('2026-07', 1), bar('2026-08', null, { inside: true }), bar('2026-09', 2), bar('2026-10', null, { statement: true }), bar('2026-11', 3)]);
  press('2026-08');
  expect(said()).toHaveTextContent('August is inside a longer statement.');
  expect(spoken()).toBe('August, inside a longer statement');
  expect(view.queryByRole('button', { name: 'Import it' })).toBeNull();
  press('2026-10');
  expect(said()).toHaveTextContent("The statement ending in October didn't show this.");
  expect(spoken()).toBe('October, balance not shown');
  expect(view.queryByRole('button', { name: 'Import it' })).toBeNull();
});

it('draws bars by size, a dashed one where nothing is known, and a sliver for zero and overdrawn', () => {
  show([bar('2026-07', -500), bar('2026-08', 0), bar('2026-09', null), bar('2026-10', 200), bar('2026-11', 100)]);
  expect(['2026-07', '2026-08', '2026-10', '2026-11'].map((m) => mark(m).height)).toEqual(['4%', '4%', '100%', '50%']);
  expect(mark('2026-09').borderStyle).toBe('dashed');
  expect(mark('2026-10').borderStyle).toBeUndefined();
  press('2026-07');
  expect(said()).toHaveTextContent('Statement ending in July -₹500.00');
});

it('draws bars when every balance is zero or less', () => {
  show([bar('2026-09', -500), bar('2026-10', 0), bar('2026-11', 0)]);
  expect(['2026-09', '2026-10', '2026-11'].map((m) => mark(m).height)).toEqual(['4%', '4%', '4%']);
});

it('marks the chosen bar', () => {
  show(four);
  expect(mark('2026-11').backgroundColor).not.toBe(mark('2026-10').backgroundColor);
  const chosen = mark('2026-11').backgroundColor;
  press('2026-10');
  expect(mark('2026-10').backgroundColor).toBe(chosen);
});

it('can be pressed anywhere in a column, at any text size', () => {
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 3 });
  show(four);
  // The column holds the whole height; the bar inside may be only a sliver of it.
  expect(StyleSheet.flatten(view.getByTestId('space-2026-08', hidden).props.style).height).toBeGreaterThanOrEqual(80);
  expect(StyleSheet.flatten(column('2026-08').props.style)).toMatchObject({ flex: 1 });
});

describe('for a screen reader', () => {
  it('is one item to adjust, a month at a time, that stops at the ends', () => {
    show(four);
    expect(chart().props).toMatchObject({ accessible: true, accessibilityRole: 'adjustable', accessibilityLabel: 'Balance at the end of each statement' });
    expect(chart().props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['increment', 'decrement']);
    // The columns are for fingers only.
    expect(view.queryByTestId('month-2026-08')).toBeNull();
    expect(spoken()).toBe('November, ₹200.00');
    step('increment');
    expect(spoken()).toBe('November, ₹200.00');
    step('decrement');
    step('decrement');
    expect(spoken()).toBe('September, no statement');
    expect(said()).toHaveTextContent('No statement ends in September.');
    step('decrement');
    step('decrement');
    expect(spoken()).toBe('August, ₹100.00');
    step('increment');
    expect(spoken()).toBe('September, no statement');
  });
});

it('goes back to the newest when the month pressed is no longer there', () => {
  show(four);
  press('2026-08');
  act(() => view.rerender(<BalanceChart bars={[...four.slice(1), bar('2026-12', 9)]} card={false} onImport={onImport} />));
  expect(said()).toHaveTextContent('Statement ending in December ₹9.00');
});
