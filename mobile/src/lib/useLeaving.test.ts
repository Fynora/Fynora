import { act, renderHook } from '@testing-library/react-native';
import { LEAVE_MS, useLeaving } from './useLeaving';

const mockStill = jest.fn(() => false);
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => mockStill() }));

const show = (first: string[]) => renderHook(
  ({ items }: { items: string[] }) => useLeaving(items, (x) => x).map((k) => (k.leaving ? `(${k.item})` : k.item)),
  { initialProps: { items: first } },
);
beforeEach(() => { jest.useFakeTimers(); mockStill.mockReturnValue(false); });
afterEach(() => jest.useRealTimers());

it('keeps an item that has gone in its place until it has closed', () => {
  const { result, rerender } = show(['a', 'b', 'c']);
  rerender({ items: ['a', 'c'] });
  expect(result.current).toEqual(['a', '(b)', 'c']);
  act(() => { jest.advanceTimersByTime(LEAVE_MS); });
  expect(result.current).toEqual(['a', 'c']);
});

it('drops the closing copy of an item that comes back', () => {
  const { result, rerender } = show(['a', 'b']);
  rerender({ items: ['a'] });
  rerender({ items: ['a', 'b'] });
  expect(result.current).toEqual(['a', 'b']);
});

it('closes the last one, and adds a new one at once', () => {
  const { result, rerender } = show(['a']);
  rerender({ items: [] });
  expect(result.current).toEqual(['(a)']);
  rerender({ items: ['b'] });
  expect(result.current).toEqual(['b']);
});

it('goes at once under reduced motion', () => {
  mockStill.mockReturnValue(true);
  const { result, rerender } = show(['a', 'b']);
  rerender({ items: ['b'] });
  expect(result.current).toEqual(['b']);
});
