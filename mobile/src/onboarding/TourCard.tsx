import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, Text, View, findNodeHandle, type ViewInstance } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, withTiming, withSpring, useSharedValue } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Button } from '../components/Button';
import { radius, shadows, spacing, typography, useTheme } from '../theme';
import { withAlpha } from '../theme/glass';
import type { TourStep } from './tourSteps';

interface Props {
  step: TourStep;
  index: number;
  count: number;
  /** 1 moving forward, -1 back: the side the new step's words come in from. */
  direction: 1 | -1;
  error?: string | null;
  /** The step's action is being saved: its button shows it, and Back and Skip are held. */
  saving?: boolean;
  /** Caps the card's height; past it the words scroll inside the card. */
  maxHeight: number;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  onAction: () => void;
}

const WORDS_MS = 220;

/** "Step 2 of 5. Add your first statement" -- read on each step, and the title group's label. */
export function stepAnnouncement(index: number, count: number, title: string): string {
  return `Step ${index + 1} of ${count}. ${title}`;
}

/**
 * The tour's card: icon, "Skip tour", the step's title and line, progress dots, Back and Next (Done
 * on the last step), plus the step's own action where it has one. Motion: the card rises in once
 * (TourOverlay); each step's words move 12 pt in from the side being moved towards while fading in,
 * inside the card; the icon pops; the current dot stretches into a short bar. Reduce Motion keeps
 * only the fades.
 */
export function TourCard({ step, index, count, direction, error, saving = false, maxHeight, onNext, onBack, onSkip, onAction }: Props) {
  const c = useTheme();
  const reduced = useReducedMotion();
  const isLast = index === count - 1;
  const titleRef = useRef<ViewInstance>(null);
  const announcement = stepAnnouncement(index, count, step.title);

  // Screen readers: say which step this is, and put focus on it, each time it changes.
  useEffect(() => {
    const node = findNodeHandle(titleRef.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
    // Android reads the polite live region below; iOS has no live regions.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  const shift = 12 * direction;
  const wordsIn = () => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ translateX: reduced ? 0 : shift }] },
      animations: {
        opacity: withTiming(1, { duration: WORDS_MS }),
        transform: [{ translateX: withTiming(0, { duration: WORDS_MS }) }],
      },
    };
  };
  const iconIn = () => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ scale: reduced ? 1 : 0.85 }] },
      animations: {
        opacity: withTiming(1, { duration: WORDS_MS }),
        transform: [{ scale: reduced ? withTiming(1, { duration: 0 }) : withSpring(1, { damping: 12, stiffness: 220 }) }],
      },
    };
  };

  return (
    // A solid card, not a GlassSurface: it floats over the live app, and on iOS 26+ the glass let
    // the screen's own text read through the tour's words -- even with a solid fill, which
    // GlassSurface puts inside the glass view (iPhone 17 simulator, 2026-12-21). The edge and the
    // lift stay those of the app's cards.
    <View
      testID="tour-card"
      style={[styles.card, { maxHeight, backgroundColor: c.card /* glass-exempt: floats over the live app; glass let the screen behind read through the tour's words */, borderColor: c.glassEdge }]}
      accessibilityViewIsModal
    >
      <View style={styles.header}>
        <Animated.View
          key={`icon-${step.key}`}
          entering={iconIn}
          style={[styles.iconCircle, { backgroundColor: withAlpha(c.brass, 0.16) }]}
        >
          <Ionicons name={step.icon as keyof typeof Ionicons.glyphMap} size={20} color={c.brass} />
        </Animated.View>
        <Pressable
          onPress={onSkip}
          disabled={saving}
          accessibilityState={{ disabled: saving }}
          hitSlop={12}
          accessibilityRole="button"
          style={[styles.skip, saving && styles.held]}
        >
          <Text style={[typography.labelM, { color: c.mutedInk }]}>Skip tour</Text>
        </Pressable>
      </View>

      {/* Keyed by step: one scroll view kept the last step's scroll position, so a step after a
          long one opened part-way down with its title cut off (largest text, 2026-12-21). */}
      <ScrollView
        key={`scroll-${step.key}`}
        testID="tour-words"
        style={styles.words}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View key={`words-${step.key}`} entering={wordsIn}>
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={announcement}
            accessibilityLiveRegion="polite"
          >
            <Text style={[typography.cardTitle, styles.title, { color: c.ink }]}>{step.title}</Text>
          </View>
          <Text style={[typography.bodyM, { color: c.mutedInk }]}>{step.body}</Text>
        </Animated.View>
      </ScrollView>

      {error ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, styles.error, { color: c.dangerInk }]}>{error}</Text>
      ) : null}

      {step.action ? (
        <View style={styles.action}>
          <Button label={step.action.label} onPress={onAction} loading={saving} testID="tour-action" />
        </View>
      ) : null}

      <View style={styles.footer}>
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: count }, (_, i) => <Dot key={i} active={i === index} reduced={reduced} />)}
        </View>
        <View style={styles.buttons}>
          {index > 0 ? (
            <Pressable
              onPress={onBack}
              disabled={saving}
              accessibilityState={{ disabled: saving }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={[styles.back, { borderColor: c.border }, saving && styles.held]}
            >
              <Ionicons name="chevron-back" size={20} color={c.ink} />
            </Pressable>
          ) : null}
          <Button
            label={isLast ? 'Done' : 'Next'}
            onPress={onNext}
            // The step's own action is the main button where there is one.
            variant={step.action ? 'secondary' : 'primary'}
            disabled={saving}
            testID="tour-next"
          />
        </View>
      </View>
    </View>
  );
}

function Dot({ active, reduced }: { active: boolean; reduced: boolean }) {
  const c = useTheme();
  const width = useSharedValue(active ? 18 : 6);
  useEffect(() => {
    width.set(reduced ? (active ? 18 : 6) : withTiming(active ? 18 : 6, { duration: 200 }));
  }, [active, reduced, width]);
  const style = useAnimatedStyle(() => ({ width: width.get() }));
  return (
    <Animated.View
      testID={active ? 'tour-dot-active' : 'tour-dot'}
      style={[styles.dot, { backgroundColor: active ? c.ink : withAlpha(c.ink, 0.2) }, style]}
    />
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.xxl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.ms,
    boxShadow: shadows.card,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconCircle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  held: { opacity: 0.4 },
  skip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  words: { flexGrow: 0 },
  title: { marginBottom: spacing.xs },
  error: {},
  action: { alignSelf: 'stretch' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { height: 6, borderRadius: 3 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginLeft: 'auto' },
  back: { width: 48, height: 48, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
