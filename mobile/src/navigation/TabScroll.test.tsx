import { createRef } from 'react';
import { Text, type FlatList, type ScrollViewInstance } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { TabFlatList, TabScrollView, TabSectionList } from './TabScroll';
import { showTabBarIfMovedBy, TabBarScrollContext, type TabBarScroll } from './useTabBarScroll';

// The handler runs on the UI thread, which Jest does not have, and Reanimated registers it on a
// native view, which Jest does not have either. So the test keeps the handler and calls it itself.
type Handler = (e: object) => void;
const mockHandlers: Handler[] = [];
const handlers = mockHandlers;
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  useEvent: (handler: (e: object) => void) => {
    mockHandlers.push(handler);
    return { workletEventHandler: { registerForEvents: () => undefined, unregisterFromEvents: () => undefined } };
  },
  withTiming: (to: number, o: { duration: number }) => ({ to, ms: o.duration }),
  withDelay: (after: number, animation: object) => ({ ...animation, after }),
}));
jest.mock('./useTabBarScroll', () => ({ ...jest.requireActual('./useTabBarScroll'), showTabBarIfMovedBy: jest.fn() }));

const shared = <T,>(first: T) => {
  let now = first;
  return { get: () => now, set: (next: T) => { now = next; } };
};
let bar: TabBarScroll;
/** What the bar was last told to do: go to a place at once, or glide to one, now or after a pause. */
let told: { to: number; after?: number; ms?: number }[];

beforeEach(() => {
  handlers.length = 0;
  told = [];
  (showTabBarIfMovedBy as jest.Mock).mockClear();
  let at = 0;
  const offset = {
    get: () => at,
    set: (next: number | { to: number }) => {
      if (typeof next === 'number') { at = next; told.push({ to: next }); } else told.push(next);
    },
  };
  bar = {
    offset, max: shared(104), movedBy: shared(0), returning: shared(false), follows: shared(true), settleMs: shared(400),
  } as unknown as TabBarScroll;
});

const event = (name: string, y: number, content = 2000, list = 700) => ({
  eventName: `12${name}`, contentOffset: { x: 0, y }, contentSize: { width: 390, height: content }, layoutMeasurement: { width: 390, height: list },
});
const drag = (h: Handler, y: number) => h(event('onScrollBeginDrag', y));
const scroll = (h: Handler, y: number, content?: number) => h(event('onScroll', y, content));

function page(ui = <TabScrollView testID="list"><Text>row</Text></TabScrollView>) {
  return render(<TabBarScrollContext.Provider value={bar}>{ui}</TabBarScrollContext.Provider>);
}

describe('a page that moves the bottom bar', () => {
  it('moves it with the scroll, then settles it once the page has stopped', () => {
    page();
    drag(handlers[0], 100);
    scroll(handlers[0], 130);
    expect(told).toEqual([{ to: 30 }, { to: 0, ms: 400, after: 120 }]);
    told = [];
    scroll(handlers[0], 170);
    expect(told).toEqual([{ to: 70 }, { to: 104, ms: 400, after: 120 }]);
  });

  it('leaves it be at either end of its way', () => {
    page();
    drag(handlers[0], 100);
    scroll(handlers[0], 400);
    expect(told).toEqual([{ to: 104 }]);
    told = [];
    scroll(handlers[0], 250);
    expect(told).toEqual([{ to: 0 }]);
  });

  it('brings it back near the top and at the end, starting that glide once', () => {
    page();
    drag(handlers[0], 100);
    scroll(handlers[0], 400);
    told = [];
    scroll(handlers[0], 1299);
    scroll(handlers[0], 1330);
    scroll(handlers[0], 1300);
    expect(told).toEqual([{ to: 0, ms: 400 }]);
    // Up from the end, it follows again.
    told = [];
    scroll(handlers[0], 1280);
    expect(told[0]).toEqual({ to: 84 });
    expect(bar.returning.get()).toBe(false);
  });

  it('is left alone by a page no finger has dragged, and by one left behind', () => {
    page(<><TabScrollView /><TabScrollView /></>);
    scroll(handlers[0], 300);
    expect(told).toEqual([]);
    drag(handlers[0], 300);
    drag(handlers[1], 50);
    scroll(handlers[0], 500);
    expect(told).toEqual([]);
    scroll(handlers[1], 80);
    expect(told[0]).toEqual({ to: 30 });
  });

  it('starts from where the finger went down, not from where the page was last seen', () => {
    page();
    drag(handlers[0], 900);
    scroll(handlers[0], 910);
    expect(told[0]).toEqual({ to: 10 });
  });

  it('does not take a drag that starts in the bounce for a scroll', () => {
    page();
    drag(handlers[0], -40);
    scroll(handlers[0], 30);
    expect(told[0]).toEqual({ to: 30 });
  });

  it('stays while a screen reader is on', () => {
    bar.follows.set(false);
    page();
    drag(handlers[0], 100);
    scroll(handlers[0], 400);
    expect(told).toEqual([]);
  });
});

describe('a page that can no longer bring the bar back itself', () => {
  it('asks for it when it closes, and not while it is open', () => {
    const { unmount } = page();
    expect(showTabBarIfMovedBy).not.toHaveBeenCalled();
    unmount();
    expect(showTabBarIfMovedBy).toHaveBeenCalledTimes(1);
  });

  it('asks for it when it becomes too short to scroll', () => {
    page();
    const list = screen.getByTestId('list');
    fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } } });
    // Laid out before its content is measured: nothing to say yet about its length.
    (showTabBarIfMovedBy as jest.Mock).mockClear();
    fireEvent(list, 'contentSizeChange', 390, 724);
    expect(showTabBarIfMovedBy).not.toHaveBeenCalled();
    fireEvent(list, 'contentSizeChange', 390, 723);
    expect(showTabBarIfMovedBy).toHaveBeenCalledWith(bar, expect.any(Number));
  });
});

describe('what a page passes to its list', () => {
  it('still arrives: handlers, pace and ref', () => {
    const onScroll = jest.fn();
    const onLayout = jest.fn();
    const onContentSizeChange = jest.fn();
    const ref = createRef<ScrollViewInstance>();
    page(<TabScrollView ref={ref} testID="list" onScroll={onScroll} onLayout={onLayout} onContentSizeChange={onContentSizeChange} scrollEventThrottle={16} />);
    const list = screen.getByTestId('list');
    fireEvent.scroll(list, { nativeEvent: { contentOffset: { y: 5 } } });
    fireEvent(list, 'layout', { nativeEvent: { layout: { height: 1 } } });
    fireEvent(list, 'contentSizeChange', 1, 2);
    expect(onScroll).toHaveBeenCalledTimes(1);
    expect(onLayout).toHaveBeenCalledTimes(1);
    expect(onContentSizeChange).toHaveBeenCalledWith(1, 2);
    expect(list.props.scrollEventThrottle).toBe(16);
    expect(ref.current).not.toBeNull();
  });

  it('works for the other lists, and outside the tabs', () => {
    const ref = createRef<FlatList<string>>();
    const { unmount } = render(
      <>
        <TabFlatList ref={ref} data={['a']} renderItem={({ item }) => <Text>{item}</Text>} />
        <TabSectionList sections={[{ data: ['b'] }]} renderItem={({ item }) => <Text>{item}</Text>} />
      </>,
    );
    expect(screen.getByText('a')).toBeTruthy();
    expect(screen.getByText('b')).toBeTruthy();
    expect(ref.current?.scrollToOffset).toBeInstanceOf(Function);
    drag(handlers[0], 100);
    scroll(handlers[0], 300);
    unmount();
    expect(showTabBarIfMovedBy).not.toHaveBeenCalled();
  });
});
