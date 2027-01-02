import { useCallback } from 'react';
import { useNavigation, useRoute, type NavigationProp, type ParamListBase, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { QuickNoteBox } from '../components/notes/QuickNoteBox';
import type { OverTabsParamList } from '../navigation/types';
import { useTabBarSpace } from '../navigation/useTabBarSpace';

/**
 * Quick note's typing screen (docs/superpowers/specs/2026-12-31-quick-note-design.md). It opens over the
 * tabs with the keyboard up. Everything on it is the box (components/notes/QuickNoteBox); this gives the
 * box its place among the app's screens: how to close, where "See all" and "Open this faster" lead, and
 * when the screen has finished sliding in.
 */
export function QuickNoteScreen() {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  // The same thing, as the stack this screen sits in: that is what says when the screen has slid in.
  const stack = useNavigation<NativeStackNavigationProp<OverTabsParamList, 'QuickNote'>>();
  const { params } = useRoute<RouteProp<OverTabsParamList, 'QuickNote'>>();
  const tabBar = useTabBarSpace();

  const close = useCallback(() => navigation.goBack(), [navigation]);
  const seeAll = useCallback(() => navigation.navigate('More', { screen: 'Notes', initial: false }), [navigation]);
  const openFaster = useCallback(() => navigation.navigate('More', { screen: 'QuickNoteShortcut', initial: false }), [navigation]);
  const slidIn = useCallback((heard: () => void) => stack.addListener('transitionEnd', (slide) => {
    if (!slide.data.closing) heard();
  }), [stack]);

  return (
    <QuickNoteBox
      opening={params?.nonce}
      onClose={close}
      onSeeAll={seeAll}
      onOpenFaster={openFaster}
      onSlidIn={slidIn}
      bottomSpace={tabBar}
    />
  );
}
