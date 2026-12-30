import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TextLink } from '../../components/sheet/SheetParts';
import { LEAST_MONTHS, type MonthBar } from '../../lib/accountMonths';
import { longMonth } from '../../lib/calendar';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import { money } from '../../lib/statementRows';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';

/** Twelve letters share the width of a small phone, so they grow less than other text. */
const LETTER_MAX_SCALE = 1.5;

/**
 * One bar for each month, from what the statements printed. Pressing anywhere in a month's column gives its
 * figure in words. Twelve columns are too narrow for a screen reader to find one by one, so it gets the chart
 * as one item to adjust, a month at a time.
 */
export function BalanceChart({ bars, card, onImport }: {
  bars: MonthBar[]; card: boolean;
  /** Null when the import is not how this account gets its balance. */
  onImport: (() => void) | null;
}) {
  const c = useTheme();
  const known = bars.filter((b) => b.value !== null);
  const [pressed, setPressed] = useState<string | null>(null);
  if (known.length < LEAST_MONTHS) return null;

  const chosen = bars.find((b) => b.month === pressed) ?? known[known.length - 1];
  const highest = Math.max(1, ...known.map((b) => b.value!));
  const [first, last] = [bars[0].month.slice(0, 4), bars[bars.length - 1].month.slice(0, 4)];
  const name = longMonth(chosen.month, first !== last);
  const title = card ? 'Total due on each statement' : 'Balance at the end of each statement';
  const missing = chosen.value === null && !chosen.statement && !chosen.inside;
  const inWords = chosen.value !== null ? money(chosen.value)
    : chosen.statement ? 'balance not shown' : chosen.inside ? 'inside a longer statement' : 'no statement';

  const choose = (month: string) => { hapticSelectionIfChanged(chosen.month, month); setPressed(month); };
  const step = (by: number) => {
    const next = bars[bars.indexOf(chosen) + by];
    if (next) setPressed(next.month);
  };

  return (
    <View>
      <Text accessibilityRole="header" style={[typography.labelM, { color: c.ink }]}>{title}, {first === last ? first : `${first} to ${last}`}</Text>
      <View style={styles.said}>
        <Text testID="chart-said" style={[typography.bodyM, styles.shrink, { color: missing ? c.warningInk : c.mutedInk }]}>
          {chosen.value !== null ? <>Statement ending in {name} <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: c.ink }]}>{money(chosen.value)}</Text></>
            : chosen.statement ? `The statement ending in ${name} didn't show this.`
              : chosen.inside ? `${name} is inside a longer statement.` : `No statement ends in ${name}.`}
        </Text>
        {missing && onImport ? <TextLink label="Import it" onPress={onImport} /> : null}
      </View>
      <View
        testID="balance-chart" accessible accessibilityRole="adjustable" accessibilityLabel={title}
        accessibilityValue={{ text: `${name}, ${inWords}` }}
        accessibilityActions={[{ name: 'increment', label: 'Next month' }, { name: 'decrement', label: 'Month before' }]}
        onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      >
        <View style={styles.columns} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {bars.map((b) => {
            const on = b === chosen;
            return (
              <Pressable key={b.month} testID={`month-${b.month}`} accessible={false} onPress={() => choose(b.month)} style={styles.column}>
                <View testID={`space-${b.month}`} style={styles.space}>
                  {/* An overdrawn month has no height of its own: its figure says it. */}
                  <View
                    testID={`bar-${b.month}`}
                    style={b.value === null
                      ? [styles.bar, styles.missing, { borderColor: withAlpha(c.warning, on ? 1 : 0.7), backgroundColor: withAlpha(c.warning, on ? 0.2 : 0) }]
                      : [styles.bar, { height: `${Math.max(4, (b.value / highest) * 100)}%`, backgroundColor: withAlpha(c.ink, on ? 0.82 : 0.3) }]}
                  />
                </View>
                <Text maxFontSizeMultiplier={LETTER_MAX_SCALE} style={[on ? typography.labelS : typography.bodyS, styles.letter, { color: on ? c.ink : c.mutedInk }]}>
                  {longMonth(b.month)[0]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  // As tall with the link as without, so the bars stay under the finger.
  said: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, minHeight: 44 },
  columns: { flexDirection: 'row' },
  // The space between two bars belongs to one of them, so no press falls between.
  column: { flex: 1, maxWidth: 52, paddingHorizontal: 2 },
  space: { height: 92, justifyContent: 'flex-end' },
  bar: { borderRadius: 5 },
  missing: { height: '60%', borderWidth: 1.5, borderStyle: 'dashed' },
  letter: { marginTop: spacing.xs, textAlign: 'center' },
});
