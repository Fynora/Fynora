import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useKeyboardVisible } from '../../lib/useKeyboardVisible';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { focusedBox } from '../TextInput';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Whether text is so big that an amount or a row of buttons goes under its words. PeopleScreen and MenuGroup use the same cut-off. */
export const useStacked = () => useWindowDimensions().fontScale >= 1.6;

/** A round button in the sheet's header. */
export function IconButton({ icon, label, onPress, disabled = false }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.icon, pressed && { backgroundColor: withAlpha(c.ink, 0.08) }, disabled && styles.off]}
    >
      <Ionicons name={icon} size={20} color={c.ink} />
    </Pressable>
  );
}

/** One button across the sheet. */
export function SheetButton({ label, icon, onPress, main = false, disabled = false, busy = false, tag, spoken }: {
  label: string; icon: IconName; onPress: () => void; main?: boolean; disabled?: boolean; busy?: boolean; tag?: string; spoken?: string;
}) {
  const c = useTheme();
  const ink = main ? c.onPrimary : c.ink;
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={spoken ?? label} accessibilityState={{ disabled, busy }}
      style={({ pressed }) => [styles.button, { backgroundColor: main ? c.primary : withAlpha(c.ink, 0.07) }, pressed && styles.pressed, disabled && styles.off]}
    >
      <Ionicons name={icon} size={18} color={ink} />
      <Text style={[typography.labelM, styles.shrink, { color: ink }]}>{label}</Text>
      {tag ? (
        <View style={[styles.tag, { backgroundColor: c.planPlusBg, borderColor: c.planPlusBorder }]}>
          <Text style={[typography.labelS, { color: c.planPlusText }]}>{tag}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function TextLink({ label, onPress, spoken, disabled = false }: { label: string; onPress: () => void; spoken?: string; disabled?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={spoken ?? label} accessibilityState={{ disabled }}
      style={[styles.link, disabled && styles.off]}
    >
      <Text style={[typography.labelM, { color: c.primary }]}>{label}</Text>
    </Pressable>
  );
}

/** A plain row that is a button: what can be done here, or with an arrow at its end, where it leads. */
export function QuietButton({ label, icon, onPress, color, hint, disabled = false, leads = false }: {
  label: string; icon: IconName; onPress: () => void; color?: string; hint?: string; disabled?: boolean; leads?: boolean;
}) {
  const c = useTheme();
  const ink = color ?? c.ink;
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.quiet, (pressed || disabled) && styles.quietOff]}
    >
      <Ionicons name={icon} size={18} color={ink} />
      <Text style={[typography.labelM, styles.grow, { color: ink }]}>{label}</Text>
      {leads ? <Ionicons name="chevron-forward" size={16} color={c.mutedInk} /> : null}
    </Pressable>
  );
}

/** A name and its value. The value goes under the name when both do not fit. */
export function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  const c = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}, ${value}`} style={styles.line}>
      <Text style={[typography.bodyM, { color: strong ? c.ink : c.mutedInk }]}>{label}</Text>
      <Text style={[typography.numberS, { color: c.ink }]}>{value}</Text>
    </View>
  );
}

/** Words that appear while a form is used: a warning, or why it was not saved. A screen reader reads them out. */
export function Said({ tone, bold, text }: { tone: 'warning' | 'danger'; bold?: string; text: string }) {
  const c = useTheme();
  const all = bold ? `${bold} ${text}` : text;
  useEffect(() => { AccessibilityInfo.announceForAccessibility(all); }, [all]);
  return (
    <View style={[styles.said, { backgroundColor: tone === 'warning' ? c.warningBg : c.dangerBg }]}>
      <Text style={[typography.bodyM, { color: c.ink }]}>{bold ? <Text style={typography.labelM}>{bold} </Text> : null}{text}</Text>
    </View>
  );
}

/** The room a sheet keeps under what it holds. The keyboard covers the home bar, so its strip would only clip the box being typed in. */
export function useSheetBottom(): number {
  const { bottom } = useSafeAreaInsets();
  return (useKeyboardVisible() ? 0 : bottom) + spacing.sm;
}

/** Keeps the field being typed in in sight when the keyboard takes room from what scrolls: neither phone does it inside a sheet. */
function useFieldInSight() {
  const scroller = useRef<ScrollViewInstance>(null);
  const scrolled = useRef(0);
  const reveal = () => {
    const field = focusedBox();
    const shown = scroller.current?.getNativeScrollRef();
    if (!field || !shown) return;
    shown.measureInWindow((_x, top, _width, height) => field.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
      const above = fieldTop - top;
      const below = above + fieldHeight + spacing.sm - height;
      // One taller than the room shows its start.
      const by = above < 0 ? above : Math.min(Math.max(below, 0), above);
      const y = Math.max(0, scrolled.current + by);
      if (y !== scrolled.current) scroller.current?.scrollTo({ y, animated: true });
    }));
  };
  const latest = useRef(reveal);
  useEffect(() => { latest.current = reveal; });
  // An iPhone is still moving the sheet when the new room is known, and would stop the scroll at where it used to end.
  const waits = Platform.OS === 'ios';
  useEffect(() => {
    if (!waits) return undefined;
    const opened = Keyboard.addListener('keyboardDidShow', () => latest.current());
    return () => opened.remove();
  }, [waits]);
  return { scroller, onLayout: waits ? undefined : reveal, onScroll: (y: number) => { scrolled.current = y; } };
}

/** What a face shows under the header, when it has no list of its own. `foot` stays in sight below what scrolls. */
export function FaceBody({ children, foot }: { children: ReactNode; foot?: ReactNode }) {
  const bottom = useSheetBottom();
  const { scroller, onLayout, onScroll } = useFieldInSight();
  // Without a foot it scrolls under the home bar: stopping above it can hide a whole row and look like the end.
  const under = foot ? 0 : bottom;
  return (
    <>
      <ScrollView
        testID="face-scroll" keyboardShouldPersistTaps="handled" style={[styles.scroll, { marginBottom: -under }]}
        contentContainerStyle={[styles.body, { paddingBottom: under + spacing.sm }]}
        ref={scroller} onLayout={onLayout} onScroll={(e) => onScroll(e.nativeEvent.contentOffset.y)} scrollEventThrottle={16}
      >
        {children}
      </ScrollView>
      {foot ? <View style={styles.foot}>{foot}</View> : null}
    </>
  );
}

const styles = StyleSheet.create({
  foot: { paddingTop: spacing.sm },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.35 },
  pressed: { opacity: 0.75 },
  shrink: { flexShrink: 1 },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, minHeight: 50, borderRadius: radius.lg,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  tag: { borderRadius: 999, borderWidth: 1, paddingHorizontal: spacing.sm, paddingVertical: 1 },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 48 },
  quietOff: { opacity: 0.45 },
  grow: { flex: 1 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: spacing.md, paddingVertical: 6 },
  said: { borderRadius: radius.lg, paddingHorizontal: spacing.ms, paddingVertical: spacing.ms },
  // Out to the sheet's edge, so the scroll bar is not drawn over the amounts.
  scroll: { flexGrow: 0, flexShrink: 1, marginHorizontal: -spacing.md },
  body: { gap: spacing.ms, paddingHorizontal: spacing.md },
});
