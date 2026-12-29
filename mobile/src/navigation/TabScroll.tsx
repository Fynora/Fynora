import { useCallback, useContext, useEffect, useRef, useState, type Ref } from 'react';
import {
  FlatList, ScrollView, SectionList,
  type FlatListProps, type LayoutChangeEvent, type NativeScrollEvent, type ScrollViewInstance, type ScrollViewProps,
  type SectionListProps,
} from 'react-native';
import { useAnimatedRef, useEvent, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { followScroll, settleTo, SETTLE_AFTER_MS, TOP_ZONE } from './tabBarScroll';
import { ALWAYS_RUN, showTabBarIfMovedBy, TabBarScrollContext } from './useTabBarScroll';

let lists = 0;

interface Watched {
  onLayout?: ((e: LayoutChangeEvent) => void) | null;
  onContentSizeChange?: ((width: number, height: number) => void) | null;
  scrollEventThrottle?: number;
}

/** Gives the page its own ref to the list, whichever kind it passed. */
function passRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === 'function') return ref(node);
  if (ref) ref.current = node;
  return undefined;
}

/**
 * Makes a page's main list move the bottom bar. The event handler is registered on the list's native
 * view and runs on the UI thread, so the bar keeps up while the app's JavaScript is busy, and the
 * page's own onScroll is left alone. Outside the tabs it does nothing.
 */
function useMovesTabBar<T>(ref: Ref<T> | undefined, props: Watched) {
  const bar = useContext(TabBarScrollContext);
  const [id] = useState(() => ++lists);
  const lastY = useSharedValue(0);

  // Made once: everything it reads is a shared value or fixed for the life of the list.
  const handler = useEvent<NativeScrollEvent & Record<string, unknown>>((e) => {
    'worklet';
    if (!bar) return;
    const end = e.contentSize.height - e.layoutMeasurement.height;
    if (e.eventName.endsWith('onScrollBeginDrag')) {
      bar.movedBy.set(id);
      lastY.set(Math.max(0, Math.min(e.contentOffset.y, end)));
      return;
    }
    if (bar.movedBy.get() !== id || !bar.follows.get()) return;
    const max = bar.max.get();
    const next = followScroll({ y: e.contentOffset.y, lastY: lastY.get(), offset: bar.offset.get(), end, max });
    lastY.set(next.y);
    if (next.show) {
      if (!bar.returning.get()) {
        bar.returning.set(true);
        bar.offset.set(withTiming(0, { duration: bar.settleMs.get(), reduceMotion: ALWAYS_RUN }));
      }
      return;
    }
    bar.returning.set(false);
    bar.offset.set(next.offset);
    if (next.offset > 0 && next.offset < max) {
      // Each scroll event replaces this, so it runs only once the page has stopped.
      bar.offset.set(withDelay(
        SETTLE_AFTER_MS,
        withTiming(settleTo(next.offset, max), { duration: bar.settleMs.get(), reduceMotion: ALWAYS_RUN }),
        ALWAYS_RUN,
      ));
    }
  }, ['onScroll', 'onScrollBeginDrag']) as unknown as {
    workletEventHandler: { registerForEvents: (tag: number) => void; unregisterFromEvents: (tag: number) => void };
  };

  const animatedRef = useAnimatedRef<any>();
  const inTabs = bar !== null;
  useEffect(() => {
    if (!inTabs) return undefined;
    return animatedRef.observe((tag) => {
      if (!tag) return undefined;
      const events = handler.workletEventHandler;
      events.registerForEvents(tag as number);
      return () => events.unregisterFromEvents(tag as number);
    });
  }, [inTabs, animatedRef, handler]);

  // Gone, or grown too short to scroll: no scroll event would ever bring the bar back.
  useEffect(() => () => { if (bar) showTabBarIfMovedBy(bar, id); }, [bar, id]);
  const height = useRef({ content: 0, list: 0 });
  const measured = (now: Partial<{ content: number; list: number }>) => {
    Object.assign(height.current, now);
    const { content, list } = height.current;
    if (bar && list > 0 && content - list < TOP_ZONE) showTabBarIfMovedBy(bar, id);
  };

  const setRef = useCallback((node: T | null) => {
    animatedRef(node as never);
    return passRef(ref, node);
  }, [animatedRef, ref]);

  return {
    ref: setRef,
    // Every frame, unless the page asked for its own pace.
    scrollEventThrottle: props.scrollEventThrottle ?? 1,
    onLayout: (e: LayoutChangeEvent) => {
      measured({ list: e.nativeEvent.layout.height });
      props.onLayout?.(e);
    },
    onContentSizeChange: (width: number, h: number) => {
      measured({ content: h });
      props.onContentSizeChange?.(width, h);
    },
  };
}

/** A page's main ScrollView: the bottom bar goes down and comes up with it. */
export function TabScrollView({ ref, ...props }: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) {
  return <ScrollView {...props} {...useMovesTabBar(ref, props)} />;
}

/** A page's main FlatList: the bottom bar goes down and comes up with it. */
export function TabFlatList<Item>({ ref, ...props }: FlatListProps<Item> & { ref?: Ref<FlatList<Item>> }) {
  return <FlatList {...props} {...useMovesTabBar(ref, props)} />;
}

/** A page's main SectionList: the bottom bar goes down and comes up with it. */
export function TabSectionList<Item, Section>(
  { ref, ...props }: SectionListProps<Item, Section> & { ref?: Ref<SectionList<Item, Section>> },
) {
  return <SectionList {...props} {...useMovesTabBar(ref, props)} />;
}
