import { StyleSheet } from 'react-native';
import { fireEvent, render, screen as view } from '@testing-library/react-native';
import type { Bar } from '../../lib/summaryBars';
import { SummaryBars } from './SummaryBars';

jest.mock('../../lib/useLargeFontScale', () => ({ ...jest.requireActual('../../lib/useLargeFontScale'), useLargeFontScale: () => false }));
let mockReduced = false;
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return { ...actual, __esModule: true, default: actual.default, useReducedMotion: () => mockReduced };
});

const onOpen = jest.fn();
const bar = (day: number, spending: number, over: Partial<Bar> = {}): Bar => ({
  period: `2026-12-${String(day).padStart(2, '0')}`, label: String(day), spending, received: 0, parts: spending ? [{ categoryId: 'c1', share: 1 }] : [],
  height: spending ? 0.5 : 0, cut: false, empty: !spending, ...over,
});
// Ten days, 32 points each on a chart 320 wide. Only the 2nd, the 5th and the 9th have payments.
const days = [bar(1, 0), bar(2, 100), bar(3, 0), bar(4, 0), bar(5, 200, { received: 92000 }), bar(6, 0), bar(7, 0), bar(8, 0), bar(9, 300), bar(10, 0)];

function show(over: Partial<Parameters<typeof SummaryBars>[0]> = {}) {
  render(<SummaryBars bars={days} by="day" chosen={null} out into colour={() => '#abcdef'} grow={false} onGrown={jest.fn()} onOpen={onOpen} {...over} />);
  fireEvent(chart(), 'layout', { nativeEvent: { layout: { width: 320, height: 90 } } });
}
const hidden = { includeHiddenElements: true };
const chart = () => view.getByTestId('summary-bars');
const press = (x: number) => fireEvent.press(chart(), { nativeEvent: { locationX: x } });
const act = (actionName: string) => fireEvent(chart(), 'accessibilityAction', { nativeEvent: { actionName } });
const spoken = () => chart().props.accessibilityValue.text;
const box = (day: number) => view.getByTestId(`bar-2026-12-${String(day).padStart(2, '0')}`, hidden);

beforeEach(() => { jest.clearAllMocks(); mockReduced = false; });

it('opens the bar that is pressed', () => {
  show();
  press(48);
  expect(onOpen).toHaveBeenCalledWith('2026-12-02');
});

it('picks the nearest bar with something in it, never an empty one', () => {
  show();
  press(1);
  press(32 * 3.1);
  press(32 * 3.3);
  press(319);
  expect(onOpen.mock.calls.flat()).toEqual(['2026-12-02', '2026-12-05', '2026-12-05', '2026-12-09']);
});

it('opens nothing when every bar is empty', () => {
  show({ bars: [bar(1, 0), bar(2, 0)] });
  press(20);
  act('activate');
  expect(onOpen).not.toHaveBeenCalled();
});

it('is one item to a screen reader, which moves it over the days with payments', () => {
  show({ chosen: '2026-12-05' });
  expect(chart().props.accessibilityRole).toBe('adjustable');
  expect(spoken()).toBe('Saturday, 5 December 2026, ₹200 spent, ₹92,000 received');
  act('increment');
  expect(spoken()).toBe('Wednesday, 9 December 2026, ₹300 spent, ₹0 received');
  act('increment');
  expect(spoken()).toMatch(/^Wednesday, 9/);
  act('decrement');
  act('decrement');
  act('decrement');
  expect(spoken()).toMatch(/^Wednesday, 2 December/);
  expect(onOpen).not.toHaveBeenCalled();
  act('activate');
  expect(onOpen).toHaveBeenCalledWith('2026-12-02');
});

it('opens what a screen reader is on when its press has no place', () => {
  show({ chosen: '2026-12-05' });
  fireEvent.press(chart(), { nativeEvent: {} });
  expect(onOpen).toHaveBeenCalledWith('2026-12-05');
});

it('follows the day when it is changed from outside', () => {
  render(<SummaryBars bars={days} by="day" chosen="2026-12-05" out into colour={() => '#abcdef'} grow={false} onGrown={jest.fn()} onOpen={onOpen} />);
  act('increment');
  view.rerender(<SummaryBars bars={days} by="day" chosen="2026-12-02" out into colour={() => '#abcdef'} grow={false} onGrown={jest.fn()} onOpen={onOpen} />);
  expect(spoken()).toMatch(/2 December/);
});

it('names a month, and only what is shown', () => {
  show({ by: 'month', into: false, bars: [bar(1, 48210, { period: '2026-12', label: 'Dec' })] });
  expect(spoken()).toBe('December 2026, ₹48,210 spent');
});

it('dims the other days when one is chosen', () => {
  show({ chosen: '2026-12-05' });
  const dim = (day: number) => StyleSheet.flatten(box(day).props.style).opacity;
  expect(dim(5)).toBe(1);
  expect(dim(2)).toBeLessThan(1);
});

it('draws a cut bar in two pieces', () => {
  show({ bars: [bar(2, 100), bar(5, 9000, { cut: true, height: 1 })] });
  expect(view.getAllByTestId('bar-cut', hidden)).toHaveLength(1);
});

it('marks money in with a dot, and draws it in green alone', () => {
  show();
  expect(view.getAllByTestId('bar-dot', hidden)).toHaveLength(1);
  view.unmount();
  show({ out: false, bars: [bar(5, 0, { received: 9, height: 1, empty: false })] });
  expect(view.queryByTestId('bar-dot', hidden)).toBeNull();
  expect(StyleSheet.flatten(view.getByTestId('bar-in', hidden).props.style).backgroundColor).toBe('#8ED3AE');
});

it('writes every fifth of many days', () => {
  show({ bars: Array.from({ length: 31 }, (_, i) => bar(i + 1, 10)) });
  const written = ['1', '6', '11', '16', '21', '26', '31'];
  for (const d of written) expect(view.getByText(d, hidden)).toBeTruthy();
  expect(view.queryByText('2', hidden)).toBeNull();
});

it('grows once, and not with less motion', () => {
  const onGrown = jest.fn();
  show({ grow: true, onGrown });
  expect(onGrown).toHaveBeenCalledTimes(1);
  view.unmount();
  mockReduced = true;
  show({ grow: true });
  const flat = StyleSheet.flatten(view.getByTestId('bars-growing', hidden).props.style);
  expect(flat.transform).toEqual([{ scaleY: 1 }]);
});
