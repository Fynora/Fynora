import { useEffect, useRef, useState, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { GlassSurface } from '../../components/GlassSurface';
import { RoundButton } from '../../components/RoundButton';
import { TextLink } from '../../components/sheet/SheetParts';
import { TextInput } from '../../components/TextInput';
import { useReduceTransparency } from '../../lib/useReduceTransparency';
import { spacing, typography, useTheme } from '../../theme';
import { dark } from '../../theme/palette';
import { glassFill } from '../../theme/glass';

export const PINNED_BAR_HEIGHT = 54;
/**
 * How far the list moves before the bar appears: the space above the large title. The list is cut
 * off at the status bar, so from here on the title would meet that edge; the bar appears at the
 * same moment and the title goes under it instead.
 */
export const PINNED_BAR_SHOWN_AFTER = spacing.sm;
const FADE_MS = 150;

/** How long typing has to pause before the list searches for what was typed. */
export const SEARCH_DEBOUNCE_MS = 300;

/** The title and its buttons, part of the list's header: it scrolls away. */
export function TitleRow({ onSearch, onAskFyn, onAdd }: {
  /** Undefined: there is nothing to search. */
  onSearch?: () => void;
  onAskFyn?: () => void;
  onAdd: () => void;
}) {
  const c = useTheme();
  return (
    <View testID="ledger-title-block" style={styles.block}>
      {/* One word beside buttons: at the largest text sizes it broke in the middle. It grows to 1.4 times and
          shrinks to fit a narrow screen. */}
      <Text
        accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.4}
        style={[typography.screenTitle, styles.title, { color: c.ink }]}
      >
        Transactions
      </Text>
      {onSearch ? <RoundButton icon="search" label="Search transactions" onPress={onSearch} /> : null}
      {onAskFyn ? <RoundButton icon="chatbubble-outline" label="Ask Fyn" onPress={onAskFyn} /> : null}
      <RoundButton icon="add" label="Add transaction" onPress={onAdd} />
    </View>
  );
}

/**
 * The search box, in the title's place. It holds what is typed itself, so a keystroke draws this box alone: held
 * by the screen, each one drew the list and typing stalled on a slow phone. To put other words in it, give it a
 * new key. Going away drops a search still waiting.
 */
export function SearchRow({ initial, focused, inputRef, onTyping, onSearch, onCancel }: {
  initial: string;
  /** Opened by hand, so the keyboard comes with it. */
  focused: boolean;
  inputRef: RefObject<TextInputInstance | null>;
  /** Every keystroke. */
  onTyping: () => void;
  /** The words to search for, once typing has paused. */
  onSearch: (text: string) => void;
  onCancel: () => void;
}) {
  const c = useTheme();
  const { bodyM } = typography;
  const [text, setText] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); };
  useEffect(() => stop, []);
  function change(next: string) {
    setText(next);
    onTyping();
    stop();
    timer.current = setTimeout(() => onSearch(next), SEARCH_DEBOUNCE_MS);
  }
  return (
    <View testID="ledger-search-row" style={styles.block}>
      <GlassSurface variant="row" style={styles.search}>
        <Ionicons name="search" size={18} color={c.mutedInk} />
        <TextInput
          ref={inputRef} value={text} onChangeText={change} autoFocus={focused} placeholder="Name, amount or reference" placeholderTextColor={c.mutedInk}
          autoCapitalize="none" autoCorrect={false} accessibilityLabel="Search transactions" returnKeyType="search"
          // Without the type size's line height: on an iPhone it pushes the text to the bottom of the box.
          style={[styles.input, { fontFamily: bodyM.fontFamily, fontWeight: bodyM.fontWeight, fontSize: bodyM.fontSize, color: c.ink }]}
        />
        {text ? (
          <Pressable onPress={() => change('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search" style={styles.clear}>
            <Ionicons name="close-circle" size={18} color={c.mutedInk} />
          </Pressable>
        ) : null}
      </GlassSurface>
      <TextLink label="Cancel" spoken="Cancel search" onPress={onCancel} />
    </View>
  );
}

/**
 * The bar's surface. Clear while the list is at rest, solid once it has moved, so nothing is cut
 * by a hard edge under the clock. A glass or blur view does not draw when it, or a view
 * above it, has an opacity below one (Expo's documented limit, from UIVisualEffectView), so glass
 * is never faded that way here: Liquid Glass animates its own style, and the tint over it is a
 * child, which may fade freely.
 */
function PinnedSurface({ solid }: { solid: boolean }) {
  const c = useTheme();
  const reducedMotion = useReducedMotion();
  // Android has no blur behind a tinted fill, so a see-through bar would show the list through it.
  const opaque = useReduceTransparency() !== false || Platform.OS !== 'ios';
  const shown = useSharedValue(solid ? 1 : 0);
  // Reanimated's timing follows the system's Reduce Motion setting and becomes immediate under it.
  useEffect(() => { shown.set(withTiming(solid ? 1 : 0, { duration: FADE_MS })); }, [solid, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.get() }));

  if (opaque) {
    return (
      <Animated.View
        testID="ledger-pinned-fill"
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.edge,
          { backgroundColor: c.card, borderBottomColor: c.border }, /* glass-exempt: the solid bar for Reduce Transparency and Android, where content must not show through */
          fade,
        ]}
      />
    );
  }

  const tint = { backgroundColor: glassFill(c), borderBottomColor: c.glassEdge };
  if (isLiquidGlassAvailable() && isGlassEffectAPIAvailable()) {
    return (
      <GlassView
        pointerEvents="none"
        colorScheme={c === dark ? 'dark' : 'light'}
        glassEffectStyle={{ style: solid ? 'regular' : 'none', animate: !reducedMotion, animationDuration: FADE_MS / 1000 }}
        style={StyleSheet.absoluteFill}
      >
        <Animated.View testID="ledger-pinned-fill" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, tint, fade]} />
      </GlassView>
    );
  }
  // iOS 16.4 to 25: a blur view cannot be faded by opacity either, and there is no simulator below
  // iOS 26 here to check an animated blur on, so it appears and disappears at once.
  return solid ? (
    <BlurView
      testID="ledger-pinned-blur"
      pointerEvents="none"
      intensity={60}
      tint={c === dark ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
      style={StyleSheet.absoluteFill}
    >
      <View testID="ledger-pinned-fill" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, tint]} />
    </BlurView>
  ) : null;
}

/**
 * Over the top of the screen, from its very top to 54 points under the status bar: what is shown and what it adds
 * up to. Hidden while the list is at rest. Its surface and its words appear together, as the title goes under it.
 */
export function PinnedBar({ shown, topInset, words, total, onTop, onSearch }: {
  shown: boolean;
  topInset: number;
  words: string;
  /** Undefined while it is added up, and when that failed. */
  total: string | undefined;
  onTop: () => void;
  onSearch: () => void;
}) {
  const c = useTheme();
  const opacity = useSharedValue(shown ? 1 : 0);
  useEffect(() => { opacity.set(withTiming(shown ? 1 : 0, { duration: FADE_MS })); }, [shown, opacity]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return (
    <View
      testID="ledger-pinned-bar"
      // Never catches a touch itself; its buttons do, and only while they are shown.
      pointerEvents={shown ? 'box-none' : 'none'}
      style={[styles.bar, { height: topInset + PINNED_BAR_HEIGHT, paddingTop: topInset }]}
    >
      <PinnedSurface solid={shown} />
      <Animated.View
        testID="ledger-pinned-contents" pointerEvents={shown ? 'box-none' : 'none'}
        accessibilityElementsHidden={!shown} importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
        style={[styles.contents, fade]}
      >
        <Pressable
          onPress={onTop} accessibilityRole="button" accessibilityLabel={[words, total].filter(Boolean).join(', ')} accessibilityHint="Goes back to the top"
          style={styles.toTop}
        >
          {/* The bar's height is fixed, so its two lines stop growing. */}
          <Text style={[typography.labelM, { color: c.ink }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{words}</Text>
          {total ? <Text style={[typography.bodyS, { color: c.mutedInk }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{total}</Text> : null}
        </Pressable>
        <RoundButton icon="search" label="Search transactions" onPress={onSearch} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingTop: spacing.sm },
  title: { flex: 1 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderRadius: 24, paddingHorizontal: spacing.md },
  input: { flex: 1, paddingVertical: spacing.ms },
  clear: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  bar: { position: 'absolute', top: 0, left: 0, right: 0 },
  edge: { borderBottomWidth: StyleSheet.hairlineWidth },
  contents: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.ml },
  toTop: { flex: 1, minHeight: 48, justifyContent: 'center' },
});
