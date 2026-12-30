import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { fmtCurrency } from '../../lib/format';
import { FLOW_TONES } from '../../lib/heroTones';
import { barTotal, parts, type FlowPart } from '../../lib/moneyFlow';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing } from '../../theme';
import type { MoneyFlow } from '../../types';
import { describePart, partName, SLOTS, slotOf } from './flowLayout';
import { HeroText } from './HeroText';

const EASE = Easing.bezier(0.22, 0.8, 0.2, 1);
const FILL_MS = 800;
const RESHAPE_MS = 550;
const LIFT_MS = 180;

/** A box that takes its share of a row, and slides there when the share changes. */
function Share({ of, dimmed = false, lifted = false, style }: { of: number; dimmed?: boolean; lifted?: boolean; style?: ViewStyle }) {
  const moving = useAnimatedStyle(() => ({
    flexGrow: withTiming(of * 100, { duration: RESHAPE_MS, easing: EASE }),
    opacity: withTiming(dimmed ? 0.3 : 1, { duration: LIFT_MS }),
    transform: [{ scaleY: withTiming(lifted ? 1.1 : 1, { duration: LIFT_MS }) }],
  }));
  return <Animated.View testID="flow-part" style={[styles.share, style, moving]} />;
}

interface Props {
  flow: MoneyFlow;
  drawn: FlowPart[];
  /** Fill the bar from the left, once. */
  fill: boolean;
  selectedKey: string | null;
  /** A part was tapped, on the bar or in the list. */
  onPress: (part: FlowPart) => void;
  /** A made-up month: every part is read out as an example, and none has payments to open. */
  example?: boolean;
}

/** One month's money as a bar, with its parts named in a list under it, three to a row. */
export function FlowBar({ flow, drawn, fill, selectedKey, onPress, example = false }: Props) {
  const [width, setWidth] = useState(0);
  const largeText = useLargeFontScale();
  const filled = useSharedValue(fill ? 0 : 1);
  useEffect(() => { filled.value = withTiming(1, { duration: FILL_MS, easing: EASE }); }, [filled]);
  const uncovered = useAnimatedStyle(() => ({ width: `${filled.value * 100}%` }));

  const total = barTotal(flow) ?? 1;
  const bySlot = new Map(drawn.map((part, i) => [slotOf(part, i), part]));
  const chosen = drawn.some((p) => p.key === selectedKey);

  function pressAt(x: number) {
    let end = 0;
    const at = drawn.find((p) => (end += (p.shown / total) * width) >= x) ?? drawn[drawn.length - 1];
    if (width > 0 && at) onPress(at);
  }

  return (
    <>
      <AboveBar flow={flow} drawn={drawn} total={total} />
      {/* The list below names the same parts with room to press, so a screen reader is given only that. */}
      <Pressable testID="flow-bar" onPress={(e) => pressAt(e.nativeEvent.locationX)} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.bar}>
        <Animated.View pointerEvents="none" style={[styles.window, uncovered]}>
          <View style={[styles.row, styles.colours, { width: width || '100%' }]}>
            {/* Every place stays, empty or not, so another month reshapes the bar instead of replacing it. */}
            {Array.from({ length: SLOTS }, (_, slot) => {
              const part = bySlot.get(slot);
              const active = !!part && part.key === selectedKey;
              return (
                <Share key={slot} of={part ? part.shown / total : 0} dimmed={chosen && !!part && !active} lifted={active}
                  style={{ ...(part ? styles.part : null), backgroundColor: FLOW_TONES.parts[slot] }} />
              );
            })}
          </View>
        </Animated.View>
      </Pressable>
      <View testID="flow-list" style={styles.list}>
        {drawn.map((part, i) => {
          const selected = part.key === selectedKey;
          const name = partName(flow, part);
          return (
            <Pressable key={part.key} onPress={() => onPress(part)} accessibilityRole="button" accessibilityState={{ selected }}
              accessibilityLabel={[example ? `Example: ${name}` : name, fmtCurrency(part.shown), describePart(flow, part).share].filter(Boolean).join(', ')}
              accessibilityHint={selected && part.id && !example ? 'Opens its payments' : undefined}
              style={[styles.item, { width: largeText ? '100%' : '33.33%' }, selected && styles.itemChosen]}>
              <View style={[styles.swatch, { backgroundColor: FLOW_TONES.parts[slotOf(part, i)] }]} />
              <HeroText type="labelS" tone="soft" numberOfLines={largeText ? 2 : 1}>{name}</HeroText>
              <HeroText type="numberS" tone="text" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>{fmtCurrency(part.shown)}</HeroText>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

/** The line over the bar: where the income ends, or what was kept. */
function AboveBar({ flow, drawn, total }: { flow: MoneyFlow; drawn: FlowPart[]; total: number }) {
  const over = parts(flow, 0).find((p) => p.kind === 'over');
  if (over) {
    return (
      <View style={styles.above}>
        <View style={styles.aboveText}>
          <HeroText type="labelS" tone="soft">Income {fmtCurrency(flow.shown.income)}</HeroText>
          <HeroText type="labelS" tone="over" style={styles.over}>
            {flow.result === 'OVERSPENT_AT_LEAST' ? 'At least ' : ''}{fmtCurrency(over.shown)} over
          </HeroText>
        </View>
        <View style={[styles.row, styles.lines]}>
          <Share of={flow.shown.income / total} style={styles.incomeLine} />
          {/* Money still to be counted sits between the two, under neither line. */}
          <Share of={(total - flow.shown.income - over.shown) / total} />
          <Share of={over.shown / total} style={styles.overLine} />
        </View>
      </View>
    );
  }
  const split = drawn.some((p) => p.kind === 'invested');
  if (!split) return <View style={styles.above} />;
  const kept = fmtCurrency(flow.shown.kept);
  return (
    <View style={styles.above}>
      <View style={[styles.aboveText, styles.right]}>
        <HeroText type="labelS" tone="text">{flow.result === 'KEPT_AT_LEAST' ? `At least ${kept} kept` : `Kept ${kept}`}</HeroText>
      </View>
      <View style={[styles.row, styles.lines]}>
        <Share of={flow.shown.expense / total} />
        <Share of={flow.shown.kept / total} style={styles.bracket} />
      </View>
    </View>
  );
}

const BAR = 46;
const LIFT_ROOM = 3;

const styles = StyleSheet.create({
  share: { flexBasis: 0, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  bar: { height: BAR + LIFT_ROOM * 2 },
  window: { overflow: 'hidden', height: '100%' },
  colours: { paddingVertical: LIFT_ROOM, height: '100%', alignItems: 'stretch' },
  part: { minWidth: 4, marginRight: 2, borderRadius: 4 },
  above: { marginTop: spacing.ms, minHeight: spacing.ms, justifyContent: 'flex-end' },
  aboveText: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.ms, paddingBottom: spacing.xs },
  right: { justifyContent: 'flex-end' },
  over: { marginLeft: 'auto' },
  lines: { height: 6, marginBottom: 2 },
  incomeLine: { height: 1, backgroundColor: FLOW_TONES.soft },
  overLine: { height: 3, backgroundColor: FLOW_TONES.over },
  bracket: { height: 6, borderWidth: 1, borderBottomWidth: 0, borderColor: FLOW_TONES.soft },
  list: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm, marginHorizontal: -6 },
  item: { minHeight: 58, paddingHorizontal: 6, paddingVertical: spacing.sm, borderRadius: 10, borderWidth: 1, borderColor: 'transparent', gap: 3 },
  itemChosen: { backgroundColor: FLOW_TONES.chosen, borderColor: FLOW_TONES.chosenEdge },
  swatch: { width: 20, height: 4, borderRadius: 2 },
});
