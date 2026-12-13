import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { LEAVE_MS } from '../../lib/useLeaving';
import { spacing, typography, useTheme } from '../../theme';
import type { SkeletonIconSize } from '../../theme/skeleton';
import { SkeletonGroup, SkeletonListRow } from '../skeletons/Skeletons';

/** The pieces every card under the hero is made of. */

/** A text button 44 points tall, so the words can sit close to the rows they belong to. */
export function TextLink({ label, onPress, spokenLabel, expanded, disabled = false }: {
  label: string; onPress: () => void; spokenLabel?: string; expanded?: boolean; disabled?: boolean;
}) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={spokenLabel ?? label}
      accessibilityState={{ disabled, ...(expanded === undefined ? null : { expanded }) }} style={[styles.link, disabled && styles.dimmed]}>
      <Text style={[typography.labelM, { color: c.primary }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * A line between rows: the first has none, so a card neither starts nor ends on a rule. At large text what
 * stood beside the words goes under them, so neither is squeezed. `oneStop`: a screen reader reads the
 * whole row in one go; only for a row with nothing to press in it.
 */
export function Row({ first, children, testID, oneStop }: { first: boolean; children: ReactNode; testID?: string; oneStop?: boolean }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  return (
    <View testID={testID} accessible={oneStop}
      style={[styles.row, largeText && styles.stacked, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
      {children}
    </View>
  );
}

/** A row's own name, and the line under it. `oneLine` is for names other people wrote, which can be any length. */
export function RowWords({ title, detail, oneLine = false }: { title: string; detail?: string; oneLine?: boolean }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  return (
    <View style={styles.words}>
      <Text numberOfLines={oneLine ? (largeText ? 2 : 1) : undefined} style={[typography.labelM, { color: c.ink }]}>{title}</Text>
      {detail ? <Text numberOfLines={oneLine && !largeText ? 1 : undefined} style={[typography.bodyS, { color: c.mutedInk }]}>{detail}</Text> : null}
    </View>
  );
}

export function SectionFailed({ text, onRetry }: { text: string; onRetry: () => void }) {
  const c = useTheme();
  return (
    <View style={styles.failed}>
      <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.ink }]}>{text}</Text>
      <TextLink label="Try again" onPress={onRetry} />
    </View>
  );
}

export function RowsLoading({ label, count, icon = null }: { label: string; count: number; icon?: SkeletonIconSize | null }) {
  return (
    <View accessible accessibilityLabel={label}>
      <SkeletonGroup>
        {Array.from({ length: count }, (_, i) => <SkeletonListRow key={i} icon={icon} divider={i < count - 1} />)}
      </SkeletonGroup>
    </View>
  );
}

/**
 * Closes from the height it last had when `leaving` is set. What it holds may have emptied itself by then,
 * and it cannot be pressed or read out while it goes.
 */
export function Leaving({ leaving, children, testID }: { leaving: boolean; children: ReactNode; testID?: string }) {
  const [height, setHeight] = useState(0);
  const left = useSharedValue(1);
  useEffect(() => { left.value = leaving ? withTiming(0, { duration: LEAVE_MS }) : 1; }, [leaving, left]);
  const closing = useAnimatedStyle(() => ({ height: leaving ? left.value * height : ('auto' as const), opacity: leaving ? left.value : 1 }));
  return (
    <Animated.View testID={testID} style={[leaving && styles.leaving, closing]} pointerEvents={leaving ? 'none' : 'auto'}
      accessibilityElementsHidden={leaving} importantForAccessibility={leaving ? 'no-hide-descendants' : 'auto'}
      onLayout={(e) => { if (!leaving) setHeight(e.nativeEvent.layout.height); }}>
      {/* The closing starts a frame after the contents have gone. Without this the row snaps shut for that
          frame, then springs back to close. */}
      <View testID="held-height" style={leaving && { minHeight: height }}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // A word narrower than 44 ("Close") keeps to the row's right edge, in line with the other actions.
  link: { minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center', alignItems: 'flex-end' },
  dimmed: { opacity: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 56, paddingVertical: spacing.sm },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  words: { flexGrow: 1, flexShrink: 1, gap: 2 },
  failed: { paddingTop: spacing.md },
  leaving: { overflow: 'hidden' },
});
