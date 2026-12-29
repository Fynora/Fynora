import { act, renderHook } from '@testing-library/react-native';
import { barTravel } from './tabBarLayout';
import { useTabBarScrollState } from './useTabBarScroll';

// The glide itself is Reanimated's; here it lands straight away.
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  withTiming: (to: number) => to,
}));
jest.mock('../lib/useScreenReaderOn', () => ({ useScreenReaderOn: () => false }));

// What was asked of the UI thread runs a moment later.
const settled = () => act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });

it('brings the bar back when the room at the phone\'s bottom edge changes', async () => {
  const { result, rerender } = renderHook(({ inset }: { inset: number }) => useTabBarScrollState(inset), { initialProps: { inset: 0 } });
  const bar = result.current;
  await settled();
  // A page sent it away, as far as it went then.
  bar.movedBy.set(7);
  bar.offset.set(barTravel(0));

  rerender({ inset: 0 });
  await settled();
  expect(bar.offset.get()).toBe(barTravel(0));

  // Other navigation buttons, or a resized window: that distance no longer hides it.
  rerender({ inset: 48 });
  await settled();
  expect(bar.max.get()).toBe(barTravel(48));
  expect(bar.offset.get()).toBe(0);
  expect(bar.movedBy.get()).toBe(0);
});
