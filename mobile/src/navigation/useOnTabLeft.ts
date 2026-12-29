import { useEffect, useRef } from 'react';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { AppTabParamList } from './types';

/** The open tab's name. */
export const tabIn = (state: { index: number; routes: readonly { name: string }[] }) => state.routes[state.index].name;

/**
 * Runs `left` when the person goes from this tab to another one. Losing focus is not that: a tab also loses it when
 * Ask Fyn opens over it, and it must still be as it was when Fyn closes.
 */
export function useOnTabLeft(navigation: BottomTabNavigationProp<AppTabParamList>, tab: keyof AppTabParamList, left: () => void) {
  const latest = useRef(left);
  useEffect(() => { latest.current = left; });
  useEffect(() => {
    let here = tabIn(navigation.getState()) === tab;
    return navigation.addListener('state', (e) => {
      const now = tabIn(e.data.state) === tab;
      if (here && !now) latest.current();
      here = now;
    });
  }, [navigation, tab]);
}
