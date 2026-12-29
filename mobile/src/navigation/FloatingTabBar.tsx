import { useContext, useEffect, useLayoutEffect, useMemo, type ReactNode, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type PressableProps, type StyleProp, type ViewInstance, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { CommonActions } from '@react-navigation/native';
import {
  BottomTabBarHeightCallbackContext,
  type BottomTabBarButtonProps,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { GlassSurface } from '../components/GlassSurface';
import { useReportTourTargetMoved, useTourRegister } from '../onboarding/TourTargetRegistry';
import type { TourTargetKey } from '../onboarding/tourSteps';
import { hapticSelection } from '../lib/haptics';
import { useKeyboardVisible } from '../lib/useKeyboardVisible';
import { shadows, typography, useTheme } from '../theme';
import {
  PILL_HEIGHT, PILL_INSET, PLUS_GAP, PLUS_SIZE, TAB_ICON_GAP, TAB_ICON_SIZE, TAB_LABEL_MAX_SCALE, TAB_LABEL_MIN_SCALE,
  TAB_OPEN_MS, TAB_OPEN_PAD, barTravel, pillCoverHeight, pillFrame, pillHideDuration, pillWidth, tabWidths,
} from './tabBarLayout';
import { openPage, PAGES_WITHOUT_BAR } from './openPage';
import { showTabBar, TabBarScrollContext } from './useTabBarScroll';

/** The tour target each tab item is (tourSteps.ts). Import's "+" registers itself (AppTabs). */
const TOUR_TARGET_BY_TAB: Partial<Record<string, TourTargetKey>> = {
  Home: 'home', Transactions: 'transactions', Insights: 'insights', More: 'more',
};

/**
 * The bottom bar: a floating glass pill of four tabs, the open one a filled shape with its name, and
 * "+" as its own button on the right. Lists scroll under it and move it (TabScroll.tsx). Passed to
 * the navigator as `tabBar` by AppTabs. Presses go through the same `tabPress` event and navigate
 * action as the library's own bar (BottomTabBar.tsx in @react-navigation/bottom-tabs 7.20), so tab
 * listeners, pop-to-top on a second press and Android back behave as they did. It also slides away
 * while the keyboard is up, while the open tab's screen hides it, and on the pages that have no bar.
 * Design: docs/superpowers/specs/2026-12-29-phone-bottom-bar-design.md.
 */
export function FloatingTabBar({ state, descriptors, navigation, insets }: BottomTabBarProps) {
  const c = useTheme();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const frame = pillFrame(windowWidth, insets.bottom);
  const cover = pillCoverHeight(insets.bottom);
  const travel = barTravel(insets.bottom);

  const reportHeight = useContext(BottomTabBarHeightCallbackContext);
  useLayoutEffect(() => {
    reportHeight?.(cover);
  }, [reportHeight, cover]);

  // The whole tab item (icon and label) is what the tour rings. One ref callback per tab, made
  // once: a new callback each render makes React detach and re-attach the ref on every commit,
  // which re-registers, which re-renders (see TourTargetRegistry's own comment).
  const register = useTourRegister();
  const reportMoved = useReportTourTargetMoved();
  const tourRefs = useMemo(() => {
    const refs: Record<string, (node: ViewInstance | null) => void> = {};
    for (const [tab, key] of Object.entries(TOUR_TARGET_BY_TAB)) {
      if (key) refs[tab] = (node) => register?.(key, node);
    }
    return refs;
  }, [register]);

  // The library's own way for a screen to hide the bar (tabBarStyle), honoured only while that
  // screen is the open tab. The Import check step uses it.
  const openRoute = state.routes[state.index];
  const openOptions = descriptors[openRoute.key].options;
  const hiddenByScreen = StyleSheet.flatten(openOptions.tabBarStyle as StyleProp<ViewStyle>)?.display === 'none';
  const page = openPage(state);
  const keyboardVisible = useKeyboardVisible();
  const hidden = keyboardVisible || hiddenByScreen || PAGES_WITHOUT_BAR.includes(page.name);
  const reducedMotion = useReducedMotion();
  const offset = useSharedValue(0);
  useEffect(() => {
    // Far enough down that the shadow goes too.
    offset.set(withTiming(hidden ? travel : 0, { duration: pillHideDuration(reducedMotion) }));
  }, [hidden, travel, reducedMotion, offset]);

  // Another page in front always starts with the bar shown, however far down the last one sent it.
  const scroll = useContext(TabBarScrollContext);
  useEffect(() => {
    if (scroll) showTabBar(scroll);
  }, [scroll, page.key]);
  const still = useSharedValue(0);
  const followed = scroll?.offset ?? still;
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: Math.max(offset.get(), followed.get()) }] }));

  const labelOf = (route: (typeof state.routes)[number]) => {
    const { options } = descriptors[route.key];
    return typeof options.tabBarLabel === 'string' ? options.tabBarLabel : options.title ?? route.name;
  };
  // A route with its own button is not in the pill: "+" sits beside it.
  const own = state.routes.filter((r) => descriptors[r.key].options.tabBarButton);
  const tabs = state.routes.filter((r) => !descriptors[r.key].options.tabBarButton);
  const openIsTab = tabs.includes(openRoute);
  const widths = tabWidths(pillWidth(windowWidth), openIsTab ? labelOf(openRoute) : null, fontScale);

  return (
    <Animated.View
      testID="tab-bar"
      pointerEvents={hidden ? 'none' : 'box-none'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={[
        styles.wrap,
        { left: frame.left, width: frame.width, bottom: frame.bottom, height: frame.height },
        slide,
      ]}
    >
      <View testID="tab-pill" style={[styles.pillWrap, styles.shadow]}>
        {/* "tablist", as on the library's own bar: it is what makes VoiceOver and TalkBack read the
            items as tabs with their position ("tab, 2 of 4"). */}
        <GlassSurface
          testID="tab-pill-glass"
          accessibilityRole="tablist"
          // Solid on Android, as every panel is there (GlassSurface): no blur, so see-through, the
          // page read through the labels.
          style={[styles.pill, Platform.OS === 'android' && styles.android]}
        >
          {tabs.map((route) => {
            const focused = route === openRoute;
            const { options } = descriptors[route.key];
            const label = labelOf(route);
            const color = focused ? options.tabBarActiveTintColor ?? c.onPrimary : options.tabBarInactiveTintColor ?? c.muted;

            const onPress = () => {
              // The one navigation control with a haptic. A press on the open tab is the same tap,
              // so it ticks too.
              hapticSelection();
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
                data: {
                  behavior: {
                    scrollToTop: focused && options.tabBarRepeatedPressBehavior?.scrollToTop !== false,
                    popToTop: focused && options.tabBarRepeatedPressBehavior?.popToTop !== false,
                  },
                },
              });
              if (!focused && !event.defaultPrevented) {
                navigation.dispatch({ ...CommonActions.navigate(route.name, route.params), target: state.key });
              }
            };

            return (
              <TabItem
                key={route.key}
                ref={tourRefs[route.name]}
                testID={`tab-${route.name}`}
                // Called on every frame it grows: the tour's ring follows it.
                onLayout={focused ? reportMoved : undefined}
                onPress={onPress}
                onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
                // Same as the library's own bar: iOS does not announce role "tab" as expected.
                accessibilityRole={Platform.OS === 'ios' ? 'button' : 'tab'}
                accessibilityState={{ selected: focused }}
                accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
                accessibilityLargeContentTitle={label}
                accessibilityShowsLargeContentViewer
                open={focused}
                width={focused ? widths.open : widths.closed}
                duration={reducedMotion ? 0 : TAB_OPEN_MS}
                fill={c.primary}
              >
                {!focused || widths.iconWithName ? options.tabBarIcon?.({ focused, color, size: TAB_ICON_SIZE }) : null}
                {focused ? (
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={TAB_LABEL_MAX_SCALE}
                    adjustsFontSizeToFit
                    minimumFontScale={TAB_LABEL_MIN_SCALE}
                    style={[typography.labelS, styles.label, { color }]}
                  >
                    {label}
                  </Text>
                ) : null}
              </TabItem>
            );
          })}
        </GlassSurface>
      </View>
      {own.map((route) => (
        <View key={route.key} testID={`tab-own-${route.name}`} style={[styles.own, styles.shadow]}>
          {descriptors[route.key].options.tabBarButton?.({ children: null } as unknown as BottomTabBarButtonProps)}
        </View>
      ))}
    </Animated.View>
  );
}

/** One tab. Its width and its filled shape grow and shrink as it opens and closes. */
function TabItem({ ref, open, width, duration, fill, children, ...press }: Omit<PressableProps, 'children' | 'style'> & {
  ref?: Ref<ViewInstance>;
  open: boolean;
  width: number;
  duration: number;
  fill: string;
  children: ReactNode;
}) {
  const w = useSharedValue(width);
  const shown = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    // `duration` is already 0 under Reduce Motion.
    w.set(withTiming(width, { duration, reduceMotion: ReduceMotion.Never }));
    shown.set(withTiming(open ? 1 : 0, { duration, reduceMotion: ReduceMotion.Never }));
  }, [open, width, duration, w, shown]);
  const size = useAnimatedStyle(() => ({ width: w.get() }));
  const shape = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return (
    <Animated.View style={[styles.item, size]}>
      <Pressable ref={ref} style={styles.press} {...press}>
        <Animated.View pointerEvents="none" style={[styles.shape, { backgroundColor: fill }, shape]} />
        {children}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: PLUS_GAP },
  pillWrap: { flex: 1, height: PILL_HEIGHT, borderRadius: PILL_HEIGHT / 2 },
  pill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: PILL_HEIGHT / 2,
    paddingHorizontal: PILL_INSET,
  },
  // Same shadow as the Transactions day card (LedgerDayCard): a shadow on the clipped native glass
  // never draws on iOS, so it goes on the unclipped wrapper. Android casts the same one there: its
  // elevation shadow on the fill showed through as a grey rim round a white box (2026-10-16).
  shadow: { boxShadow: shadows.card },
  android: { overflow: 'hidden' },
  own: { width: PLUS_SIZE, height: PLUS_SIZE, borderRadius: PLUS_SIZE / 2 },
  item: { height: '100%' },
  press: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: TAB_ICON_GAP, paddingHorizontal: TAB_OPEN_PAD, overflow: 'hidden',
  },
  shape: { position: 'absolute', left: 0, right: 0, top: PILL_INSET, bottom: PILL_INSET, borderRadius: PILL_HEIGHT / 2 },
  // Gives way before the icon does.
  label: { flexShrink: 1 },
});
