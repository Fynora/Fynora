import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { HeroText } from '../../components/moneyFlow/HeroText';
import { formatDate } from '../../lib/calendar';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { FLOW_TONES } from '../../lib/heroTones';
import { monthName } from '../../lib/ledgerView';
import { signedRupees } from '../../lib/rupees';
import type { Bar } from '../../lib/summaryBars';
import { spacing } from '../../theme';
import type { Chart } from './chart';

/** The part of a bar outside the top four categories. */
const GREY = '#99958C';
const TALL = 44;
/** The end of a cut bar that stands apart, and the gap under it. */
const CUT = { end: 5, gap: 3 };
const LABEL_MAX_SCALE = 1.5;

const spokenDay = (day: string) => formatDate(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/**
 * One bar for each month or day. Most are too narrow to hit, so a press anywhere in the chart's height opens the
 * nearest one with something in it, and a screen reader gets the chart as one item to move along.
 */
export function SummaryBars({ bars, by, chosen, out, into, colour, grow, onGrown, onOpen }: Omit<Chart, 'more'> & {
  /** The day shown, when it is one day. */
  chosen: string | null;
  colour: (categoryId: string) => string | undefined;
  /** Whether the bars grow as they appear. `onGrown` says they have started. */
  grow: boolean;
  onGrown: () => void;
  onOpen: (period: string) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const still = useReducedMotion();
  const [width, setWidth] = useState(300);
  const [moved, setMoved] = useState<{ to: string; from: string | null } | null>(null);
  const height = useSharedValue(grow && !still ? 0 : 1);
  useEffect(() => {
    if (!grow) return;
    height.value = withTiming(1, { duration: still ? 0 : 500, easing: Easing.bezier(0.22, 0.8, 0.2, 1) });
    onGrown();
    // Once, as the chart appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const growing = useAnimatedStyle(() => ({ transform: [{ scaleY: height.value }] }));

  const full = bars.filter((b) => !b.empty);
  // Where a screen reader last went, until the day is changed some other way.
  const at = full.find((b) => b.period === (moved?.from === chosen ? moved.to : chosen)) ?? full.find((b) => b.period === chosen) ?? full[0];
  const slot = width / bars.length;

  const inWords = (b: Bar) => [
    by === 'month' ? monthName(b.period) : spokenDay(b.period),
    out && `${signedRupees(b.spending)} spent`, into && `${signedRupees(b.received)} received`,
  ].filter(Boolean).join(', ');

  const open = (b: Bar | undefined) => {
    if (!b) return;
    hapticSelectionIfChanged(chosen, b.period);
    onOpen(b.period);
  };
  const pressAt = (x: number | undefined) => {
    if (x === undefined) return open(at);
    const away = (b: Bar) => Math.abs((bars.indexOf(b) + 0.5) * slot - x);
    open([...full].sort((a, b) => away(a) - away(b))[0]);
  };
  const act = (name: string) => {
    if (name === 'activate') return open(at);
    const next = full[full.indexOf(at) + (name === 'increment' ? 1 : -1)];
    if (next) setMoved({ to: next.period, from: chosen });
  };

  const needed = (by === 'month' ? 24 : 15) * Math.min(fontScale, LABEL_MAX_SCALE);
  const every = Math.max(Math.ceil(needed / slot), by === 'day' && bars.length > 12 ? 5 : 1);

  return (
    <Pressable
      testID="summary-bars" onPress={(e) => pressAt(e.nativeEvent.locationX)} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityRole="adjustable" accessibilityLabel={by === 'month' ? 'Months' : 'Days'} accessibilityValue={{ text: at ? inWords(at) : 'No payments' }}
      accessibilityHint={by === 'month' ? 'Opens the month' : 'Shows only that day'}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={(e) => act(e.nativeEvent.actionName)}
      style={styles.chart}
    >
      {/* Presses are measured from the chart's own edge, so nothing in it may take one. */}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.View testID="bars-growing" style={[styles.row, styles.bars, growing]}>
          {bars.map((b) => (
            <View key={b.period} testID={`bar-${b.period}`} style={[styles.column, { opacity: chosen && b.period !== chosen ? 0.35 : 1 }]}>
              {out && into && b.received > 0 ? <View testID="bar-dot" style={styles.dot} /> : null}
              {b.height > 0 ? <OneBar bar={b} out={out} colour={colour} width={Math.min(slot * 0.74, by === 'month' ? 20 : 10)} /> : null}
            </View>
          ))}
        </Animated.View>
        <View style={styles.row}>
          {bars.map((b, i) => (
            <View key={b.period} style={styles.column}>
              {i % every === 0 ? (
                <HeroText type="caption" tone={b.period === chosen ? 'text' : 'soft'} numberOfLines={1} maxFontSizeMultiplier={LABEL_MAX_SCALE} style={styles.label}>{b.label}</HeroText>
              ) : null}
            </View>
          ))}
        </View>
      </View>
    </Pressable>
  );
}

function OneBar({ bar, out, colour, width }: { bar: Bar; out: boolean; colour: (id: string) => string | undefined; width: number }) {
  const height = Math.max(3, bar.height * TALL);
  const parts = out
    ? bar.parts.map((p) => <View key={p.categoryId ?? ''} style={{ flexGrow: p.share, backgroundColor: (p.categoryId && colour(p.categoryId)) || GREY }} />)
    : [<View key="in" testID="bar-in" style={[styles.in, styles.whole]} />];
  if (!bar.cut) return <View style={[styles.bar, { width, height }]}>{parts}</View>;
  return (
    <>
      <View testID="bar-cut" style={[styles.bar, styles.end, { width, backgroundColor: out ? (bar.parts[0]?.categoryId && colour(bar.parts[0].categoryId)) || GREY : FLOW_TONES.in }]} />
      <View style={[styles.bar, { width, height: height - CUT.end - CUT.gap }]}>{parts}</View>
    </>
  );
}

const styles = StyleSheet.create({
  chart: { marginTop: spacing.xs },
  row: { flexDirection: 'row' },
  bars: { height: TALL + 8, transformOrigin: 'bottom' },
  column: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  bar: { borderRadius: 3, overflow: 'hidden', gap: StyleSheet.hairlineWidth },
  end: { height: CUT.end, marginBottom: CUT.gap },
  whole: { flex: 1 },
  in: { backgroundColor: FLOW_TONES.in },
  dot: { width: 5, height: 5, borderRadius: 3, marginBottom: 2, backgroundColor: FLOW_TONES.in },
  // Wider than a day's own column, and centred on it.
  label: { width: 44, marginTop: 4, textAlign: 'center' },
});
