import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSpring, withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../theme';
import { withAlpha } from '../theme/glass';
import type { Rect } from './tourGeometry';

const GLIDE = { damping: 18, stiffness: 180 };
const PULSE_MS = 1600;

/**
 * The ring round the control a tour step is about. It glides from one control to the next, and
 * breathes while it rests (a second outline that grows by 6% and fades, every 1.6 s). With Reduce
 * Motion it moves at once and does not breathe. Draws nothing without a rect, and is hidden from
 * screen readers: the card says what it points at.
 *
 * `pulse` is off under Jest: a repeating animation fires a timer every fake millisecond there
 * (see reanimated-infinite-animation-fake-timers in the project notes).
 */
export function TourSpotlight({ rect, pulse = process.env.JEST_WORKER_ID === undefined }: { rect: Rect | null; pulse?: boolean }) {
  const c = useTheme();
  const reduced = useReducedMotion();
  const x = useSharedValue(rect?.x ?? 0);
  const y = useSharedValue(rect?.y ?? 0);
  const width = useSharedValue(rect?.width ?? 0);
  const height = useSharedValue(rect?.height ?? 0);
  const opacity = useSharedValue(0);
  const breath = useSharedValue(0);
  const placed = useRef(false);

  useEffect(() => {
    if (!rect) {
      placed.current = false;
      opacity.set(0);
      return;
    }
    // The first placement, and every one under Reduce Motion, is immediate: there is nowhere
    // to glide from.
    const move = (v: typeof x, to: number) => v.set(!placed.current || reduced ? to : withSpring(to, GLIDE));
    move(x, rect.x);
    move(y, rect.y);
    move(width, rect.width);
    move(height, rect.height);
    opacity.set(reduced ? 1 : withTiming(1, { duration: 200 }));
    placed.current = true;
  }, [rect, reduced, x, y, width, height, opacity]);

  const breathing = Boolean(rect) && pulse && !reduced;
  useEffect(() => {
    if (!breathing) {
      cancelAnimation(breath);
      breath.set(0);
      return undefined;
    }
    breath.set(withRepeat(withTiming(1, { duration: PULSE_MS }), -1, false));
    return () => cancelAnimation(breath);
  }, [breathing, breath]);

  const frame = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateX: x.get() }, { translateY: y.get() }],
    width: width.get(),
    height: height.get(),
    borderRadius: height.get() / 2,
  }));
  const glow = useAnimatedStyle(() => ({
    opacity: 0.6 * (1 - breath.get()),
    transform: [{ scale: 1 + 0.06 * breath.get() }],
    borderRadius: height.get() / 2,
  }));

  if (!rect) return null;
  return (
    <Animated.View
      testID="tour-spotlight"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.ring, { borderColor: c.brass, boxShadow: `0 0 16px ${withAlpha(c.brass, 0.55)}` }, frame]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, styles.glow, { borderColor: c.brass }, glow]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute', left: 0, top: 0, borderWidth: 2 },
  glow: { borderWidth: 2, margin: -2 },
});
