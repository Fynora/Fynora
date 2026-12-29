import { createContext, useEffect, useMemo } from 'react';
import { ReduceMotion, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { useScreenReaderOn } from '../lib/useScreenReaderOn';
import { SETTLE_MS } from './tabBarScroll';
import { barTravel } from './tabBarLayout';

/** What the bottom bar and the pages' lists share. All of it is read and written on the UI thread. */
export interface TabBarScroll {
  /** How far down the bar is: 0 shown, `max` out of sight. */
  offset: SharedValue<number>;
  max: SharedValue<number>;
  /** The list a finger last dragged (TabScroll's own number for it), the only one that moves the bar.
   *  0 for none: a page left behind while still coasting, or one that scrolls itself, moves nothing. */
  movedBy: SharedValue<number>;
  /** The bar is already on its way back up, so further scroll events here must not start it again. */
  returning: SharedValue<boolean>;
  /** False while a screen reader is on: the bar then stays. */
  follows: SharedValue<boolean>;
  settleMs: SharedValue<number>;
}

/** Null outside the tabs, where there is no bar to move. */
export const TabBarScrollContext = createContext<TabBarScroll | null>(null);

/** Never skipped by the library under Reduce Motion: `settleMs` is 0 then, which does it here. A
 *  skipped withDelay would settle the bar on every scroll event instead of when the page stops. */
export const ALWAYS_RUN = ReduceMotion.Never;

/** Brings the bar back up and lets go of the list that moved it. */
function comeBack(bar: TabBarScroll) {
  'worklet';
  bar.movedBy.set(0);
  bar.returning.set(true);
  bar.offset.set(withTiming(0, { duration: bar.settleMs.get(), reduceMotion: ALWAYS_RUN }));
}

export function showTabBar(bar: TabBarScroll) {
  scheduleOnUI(comeBack, bar);
}

/** For a list that is gone or can no longer scroll: nothing else would bring back the bar it sent away. */
export function showTabBarIfMovedBy(bar: TabBarScroll, list: number) {
  scheduleOnUI((b: TabBarScroll, id: number) => {
    'worklet';
    if (b.movedBy.get() === id) comeBack(b);
  }, bar, list);
}

export function useTabBarScrollState(insetBottom: number): TabBarScroll {
  const reducedMotion = useReducedMotion();
  const screenReader = useScreenReaderOn();
  const offset = useSharedValue(0);
  const max = useSharedValue(barTravel(insetBottom));
  const movedBy = useSharedValue(0);
  const returning = useSharedValue(false);
  const follows = useSharedValue(true);
  const settleMs = useSharedValue(SETTLE_MS);
  const bar = useMemo(
    () => ({ offset, max, movedBy, returning, follows, settleMs }),
    [offset, max, movedBy, returning, follows, settleMs],
  );
  useEffect(() => {
    max.set(barTravel(insetBottom));
    // A bar already away is away by the old distance, and part of it could show at the new one.
    showTabBar(bar);
  }, [insetBottom, max, bar]);
  useEffect(() => { settleMs.set(reducedMotion ? 0 : SETTLE_MS); }, [reducedMotion, settleMs]);
  useEffect(() => {
    follows.set(!screenReader);
    if (screenReader) showTabBar(bar);
  }, [screenReader, follows, bar]);
  return bar;
}
