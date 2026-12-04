import { act, render } from '@testing-library/react-native';
import { RefreshControl, Text } from 'react-native';
import { AppRefreshControl } from './AppRefreshControl';
import { expectHaptics } from '../test/haptics';
import { __setHapticsStateForTests } from '../lib/haptics';

// React Native calls the native control's onRefresh when a pull is committed; that is the handler
// this reaches, the inner RefreshControl's.
it('one impact when a pull is committed, then the refresh runs', () => {
  const onRefresh = jest.fn();
  const view = render(<AppRefreshControl refreshing={false} onRefresh={onRefresh} />);
  view.UNSAFE_getByType(RefreshControl).props.onRefresh();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expectHaptics({ impact: 1 });
});

// Android's ScrollView does not nest the control; it clones the refreshControl element with a style
// and the scroll view itself as its child (ScrollView.js, Platform.OS === 'android'). The wrapper
// must hand both straight to RefreshControl, or pull to refresh renders an empty Android screen.
it('passes a style and a child through, as Android ScrollView supplies them', () => {
  const view = render(
    <AppRefreshControl refreshing={false} onRefresh={jest.fn()} style={{ flex: 1 }}>
      <Text>the list</Text>
    </AppRefreshControl>
  );
  const inner = view.UNSAFE_getByType(RefreshControl);
  expect(inner.props.style).toEqual({ flex: 1 });
  // React Native's jest stand-in for the native control does not draw children, so the hand-off
  // is checked on the props the real control would render them from.
  expect(inner.props.children.props.children).toBe('the list');
});

it('the refresh still runs, without a haptic, when haptics are off', () => {
  __setHapticsStateForTests('off');
  const onRefresh = jest.fn();
  const view = render(<AppRefreshControl refreshing={false} onRefresh={onRefresh} />);
  view.UNSAFE_getByType(RefreshControl).props.onRefresh();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expectHaptics({});
});

// A background fetch (a stale list reloading as its tab opens) told iOS to refresh for a tenth of a
// second, and iOS kept the space the spinner had made: an empty band over the screen until it was left.
describe('only a pull shows the spinner', () => {
  const shown = (view: ReturnType<typeof render>) => view.UNSAFE_getByType(RefreshControl).props.refreshing;
  const control = (refreshing: boolean, onRefresh = jest.fn()) => <AppRefreshControl refreshing={refreshing} onRefresh={onRefresh} />;
  const pull = (view: ReturnType<typeof render>) => act(() => view.UNSAFE_getByType(RefreshControl).props.onRefresh());

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('not a fetch that started by itself', () => {
    const view = render(control(false));
    view.rerender(control(true));
    expect(shown(view)).toBe(false);
    view.rerender(control(false));
    expect(shown(view)).toBe(false);
  });

  it('from the pull until its refresh ends, then not for the next fetch', () => {
    const view = render(control(false));
    pull(view);
    view.rerender(control(true));
    expect(shown(view)).toBe(true);
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(shown(view)).toBe(true); // a slow refresh keeps it
    view.rerender(control(false));
    expect(shown(view)).toBe(false);
    view.rerender(control(true));
    expect(shown(view)).toBe(false);
  });

  it('a pull while a fetch is already running', () => {
    const view = render(control(true));
    expect(shown(view)).toBe(false);
    pull(view);
    expect(shown(view)).toBe(true);
    view.rerender(control(false));
    expect(shown(view)).toBe(false);
  });

  // Offline, say: nothing was fetched, so nothing ends. A fetch much later is not that pull's.
  it('a pull that starts no fetch is over', () => {
    const view = render(control(false));
    pull(view);
    act(() => { jest.advanceTimersByTime(3_000); });
    view.rerender(control(true));
    expect(shown(view)).toBe(false);
  });
});
