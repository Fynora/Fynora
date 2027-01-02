import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark } from './BrandMark';
import { Button } from './Button';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { fonts, spacing, typography, useTheme } from '../theme';

export const PIN_LENGTH = 4;

/**
 * How far the digits, heading and messages grow with the phone's text size. A digit any bigger is cut
 * off by its key, and wording any bigger pushes the bottom row of keys off a small phone.
 */
const TEXT_MAX_SCALE = 1.8;

/**
 * Screens shorter than this get smaller keys and tighter gaps. At the full sizes the setup page needs
 * about 710 points plus the status bar and home bar, which a phone of 812 has and one of 667 does not.
 */
const COMPACT_BELOW = 800;

/** How far the row of boxes moves, left then right, when a PIN is turned away. */
const SHAKE = [-9, 9, -6, 6, 0];

const ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

/** The Fynora mark and name, as on the sign-in pages: the PIN pages come straight after them. */
export function PinBrand() {
  const c = useTheme();
  return (
    <View style={styles.brandRow}>
      <BrandMark size={28} />
      <Text style={[styles.brandName, { color: c.ink }]}>FYNORA</Text>
    </View>
  );
}

/**
 * A 4-digit PIN entry pad: the heading at the top, four boxes that show how many digits are in (never
 * which), and a 3x4 keypad at the bottom of the screen, where a thumb reaches it. Hands the PIN to
 * `onComplete` the moment the fourth digit lands and starts empty again, so a wrong PIN can be
 * retyped at once.
 *
 * Optional parts, all off unless asked for: the Fynora mark (`brand`), a Back key (`onBack`), a step
 * marker (`progress`), a link under the error (`errorAction`), a line under the keys (`note`), a
 * Face ID / fingerprint key in the bottom-left (`onBiometric`) and the finished look (`done`).
 *
 * The Back key is also what the Android back button does. It does nothing while `busy` and is not
 * drawn once `done`, but its row keeps its height either way, so nothing under it moves.
 *
 * When a PIN is turned away the boxes turn red and shake once; the red clears at the next digit. The
 * message stays, since it can carry how many tries are left. It is read aloud each time a PIN comes
 * back with one: iOS has no live regions, and Android reads one only when its wording changes.
 *
 * At large text sizes the Fynora mark makes way for the wording, and whatever still does not fit
 * scrolls: every key has to be reachable, or the phone cannot be unlocked.
 *
 * Purely presentational: checking, counting tries and signing out belong to the caller.
 */
export function PinPad({
  title,
  subtitle,
  error,
  busy = false,
  onComplete,
  onBiometric,
  footer,
  brand = false,
  onBack,
  progress,
  errorAction,
  note,
  done = false,
}: {
  title: string;
  subtitle?: string;
  error?: string | null;
  busy?: boolean;
  onComplete: (pin: string) => void;
  onBiometric?: () => void;
  footer?: ReactNode;
  brand?: boolean;
  onBack?: () => void;
  progress?: { step: number; of: number };
  errorAction?: { label: string; onPress: () => void };
  note?: string;
  done?: boolean;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const largeText = useLargeFontScale();
  const compact = useWindowDimensions().height < COMPACT_BELOW;
  const [digits, setDigits] = useState('');
  // The same digits, for the keys to read. Two taps can arrive before the pad has drawn the first,
  // and the second would then add itself to digits that are one short: a lost digit is a wrong PIN.
  const typed = useRef('');
  // PINs handed over so far, and whether a digit has been typed since the last one.
  const [submitted, setSubmitted] = useState(0);
  const [typedSince, setTypedSince] = useState(false);
  const [offset] = useState(() => new Animated.Value(0));
  // Which handed-over PIN the message on screen was last shaken and read aloud for, and what it
  // said. None yet, so a pad that opens with a message already (a PIN that could not be saved)
  // gives it too.
  const answeredFor = useRef(-1);
  const lastMessage = useRef<string | null>(null);

  // Once per PIN that comes back with a message. While `busy` the answer is not in yet, and the
  // message on screen is still the one for the PIN before.
  useEffect(() => {
    if (!error || busy || submitted === answeredFor.current) return;
    answeredFor.current = submitted;
    const repeated = error === lastMessage.current;
    lastMessage.current = error;
    // Android reads the live region below by itself, but only when its wording changes.
    // Queued, so a page change said at the same moment does not cut it off.
    if (Platform.OS === 'ios' || repeated) AccessibilityInfo.announceForAccessibilityWithOptions(error, { queue: true });
    void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled())
      .then((still) => {
        if (still) return;
        Animated.sequence(
          SHAKE.map((toValue) => Animated.timing(offset, { toValue, duration: 55, useNativeDriver: true }))
        ).start();
      })
      .catch(() => {});
  }, [error, busy, submitted, offset]);

  // Android's back button is the Back key. Taken for as long as there is one, so that it cannot
  // leave the app halfway through saving a PIN either; it just does nothing then.
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);
  const hasBack = onBack !== undefined;
  const canGoBack = !busy && !done;
  useEffect(() => {
    if (!hasBack) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) onBackRef.current?.();
      return true;
    });
    return () => subscription.remove();
  }, [hasBack, canGoBack]);

  function pressDigit(d: string) {
    if (busy || done) return;
    const next = typed.current + d;
    if (next.length < PIN_LENGTH) {
      typed.current = next;
      setDigits(next);
      setTypedSince(true);
      return;
    }
    typed.current = '';
    setDigits('');
    setTypedSince(false);
    setSubmitted((n) => n + 1);
    onComplete(next);
  }

  function pressDelete() {
    if (busy || done) return;
    typed.current = typed.current.slice(0, -1);
    setDigits(typed.current);
  }

  const turnedAway = !!error && !busy && !typedSince && !done;
  const entered = done ? PIN_LENGTH : digits.length;
  const keyHeight = compact ? KEY_HEIGHT_COMPACT : KEY_HEIGHT;

  function boxColors(i: number) {
    if (turnedAway) return { borderColor: c.dangerInk, backgroundColor: c.dangerBg };
    // The box the next digit goes into is outlined like the filled ones, so it is plain where typing is.
    const borderColor = done ? c.success : i <= digits.length ? c.ink : `${c.muted}59`;
    return { borderColor, backgroundColor: c.card }; // glass-exempt: PIN boxes sit on the opaque PIN page, which is never translucent
  }

  const digitKey = (d: string) => (
    <PadKey key={d} label={d} height={keyHeight} off={done} onPress={() => pressDigit(d)}>
      <Text
        maxFontSizeMultiplier={TEXT_MAX_SCALE}
        style={[typography.numberL, compact ? styles.keyTextCompact : null, { color: c.ink }]}
      >
        {d}
      </Text>
    </PadKey>
  );

  return (
    <ScrollView
      testID="pin-pad-scroll"
      style={styles.scroll}
      contentContainerStyle={[
        styles.container,
        {
          paddingTop: Math.max(spacing.lg, insets.top + spacing.sm),
          paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.sm),
        },
      ]}
      alwaysBounceVertical={false}
    >
      {onBack || (brand && !largeText) ? (
        <View testID="pin-pad-header" style={styles.header}>
          {onBack && !done ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onBack}
              disabled={busy}
              style={({ pressed }) => [
                styles.back,
                { borderColor: c.border, backgroundColor: pressed ? c.border : c.card },
              ]}
            >
              <Ionicons name="chevron-back" size={22} color={c.ink} />
            </Pressable>
          ) : (
            <View style={styles.headerSide} />
          )}
          {brand && !largeText ? (
            <PinBrand />
          ) : null}
          <View style={styles.headerSide} />
        </View>
      ) : null}

      {progress ? (
        <View style={[styles.progress, compact ? styles.progressCompact : null]}>
          <View style={styles.progressBars}>
            {Array.from({ length: progress.of }, (_, i) => (
              <View
                key={i}
                style={[styles.progressBar, { backgroundColor: i < progress.step ? c.ink : `${c.muted}59` }]}
              />
            ))}
          </View>
          <Text maxFontSizeMultiplier={TEXT_MAX_SCALE} style={[typography.labelS, { color: c.muted }]}>
            {`Step ${progress.step} of ${progress.of}`}
          </Text>
        </View>
      ) : null}

      <Text
        maxFontSizeMultiplier={TEXT_MAX_SCALE}
        style={[typography.screenTitle, styles.title, compact ? styles.titleCompact : null, { color: c.ink }]}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {subtitle ? (
        <Text maxFontSizeMultiplier={TEXT_MAX_SCALE} style={[typography.bodyM, styles.subtitle, { color: c.muted }]}>
          {subtitle}
        </Text>
      ) : null}

      <Animated.View
        style={[styles.boxes, compact ? styles.boxesCompact : null, { transform: [{ translateX: offset }] }]}
        accessible
        accessibilityLabel={`${entered} of ${PIN_LENGTH} digits entered`}
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <View key={i} testID={`pin-box-${i}`} style={[styles.box, compact ? styles.boxCompact : null, boxColors(i)]}>
            {i < entered ? <View style={[styles.dot, { backgroundColor: done ? c.success : c.ink }]} /> : null}
          </View>
        ))}
      </Animated.View>

      <View style={styles.message}>
        <Text
          maxFontSizeMultiplier={TEXT_MAX_SCALE}
          style={[typography.labelM, styles.error, { color: c.dangerInk }]}
          accessibilityLiveRegion="polite"
        >
          {error ?? ' '}
        </Text>
        {error && errorAction ? (
          <Button label={errorAction.label} onPress={errorAction.onPress} variant="link" disabled={busy} />
        ) : null}
      </View>

      <View style={styles.spacer} />

      <View style={[styles.pad, done ? styles.padOff : null]}>
        {ROWS.map((row) => (
          <View key={row.join('')} style={styles.row}>{row.map(digitKey)}</View>
        ))}
        <View style={styles.row}>
          {onBiometric ? (
            <PadKey label="Unlock with Face ID or fingerprint" height={keyHeight} off={done} plain onPress={onBiometric}>
              <Ionicons name="finger-print" size={28} color={c.ink} />
            </PadKey>
          ) : (
            <View style={styles.keySpacer} />
          )}
          {digitKey('0')}
          <PadKey label="Delete" height={keyHeight} off={done} plain onPress={() => pressDelete()}>
            <Ionicons name="backspace-outline" size={26} color={c.ink} />
          </PadKey>
        </View>
      </View>

      {note ? (
        <View style={styles.note}>
          <Ionicons name="lock-closed-outline" size={14} color={c.muted} />
          <Text maxFontSizeMultiplier={TEXT_MAX_SCALE} style={[typography.bodyS, styles.noteText, { color: c.muted }]}>
            {note}
          </Text>
        </View>
      ) : null}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </ScrollView>
  );
}

/** One key of the pad. The digits are tiles; the Face ID / fingerprint and Delete keys are `plain`. */
function PadKey({
  label,
  height,
  onPress,
  off,
  plain = false,
  children,
}: {
  label: string;
  height: number;
  onPress: () => void;
  /** Faded by the pad once it is done, and said to be off as well. */
  off: boolean;
  plain?: boolean;
  children: ReactNode;
}) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.key,
        { height },
        plain
          ? { backgroundColor: pressed ? c.border : 'transparent' }
          : { borderWidth: 1, borderColor: c.border, backgroundColor: pressed ? c.border : c.card },
      ]}
    >
      {children}
    </Pressable>
  );
}

// 26-point digits at TEXT_MAX_SCALE on Android's tallest line (1.33) need 62.2 points; 22-point ones, 52.7.
const KEY_HEIGHT = 64;
const KEY_HEIGHT_COMPACT = 54;
const HEADER_HEIGHT = 44;

const styles = StyleSheet.create({
  scroll: { flex: 1, width: '100%' },
  container: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.lg },
  header: {
    width: '100%',
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerSide: { width: HEADER_HEIGHT, height: HEADER_HEIGHT },
  back: {
    width: HEADER_HEIGHT,
    height: HEADER_HEIGHT,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  brandName: { fontFamily: fonts.display, fontSize: 15, letterSpacing: 2.4 },
  progress: { alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  progressCompact: { marginTop: spacing.ms },
  progressBars: { flexDirection: 'row', gap: 6 },
  progressBar: { width: 34, height: 4, borderRadius: 2 },
  title: { marginTop: spacing.lg, textAlign: 'center' },
  titleCompact: { marginTop: spacing.md },
  subtitle: { marginTop: spacing.sm, textAlign: 'center', maxWidth: 300 },
  boxes: { flexDirection: 'row', gap: spacing.ms, marginTop: spacing.lg },
  boxesCompact: { marginTop: spacing.md },
  box: {
    width: 58,
    height: 66,
    borderRadius: 18,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxCompact: { width: 52, height: 58, borderRadius: 16 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  message: { alignItems: 'center', marginTop: spacing.ms, gap: spacing.sm },
  error: { minHeight: 20, textAlign: 'center' },
  spacer: { flexGrow: 1, minHeight: spacing.sm },
  pad: { width: '100%', maxWidth: 380, gap: 10 },
  padOff: { opacity: 0.35 },
  row: { flexDirection: 'row', gap: 10 },
  key: { flex: 1, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  keySpacer: { flex: 1 },
  keyTextCompact: { fontSize: 22, lineHeight: 26 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.md },
  noteText: { flexShrink: 1 },
  footer: { width: '100%', alignItems: 'center', marginTop: spacing.ms },
});
