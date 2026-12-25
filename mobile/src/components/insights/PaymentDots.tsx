import { StyleSheet, Text, View } from 'react-native';
import type { InsightsAmount } from '../../api/endpoints';
import { rupees } from '../../lib/insightsPage';
import { AMOUNT_MAX_SCALE, useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography } from '../../theme';
import type { LineTones } from './PaymentLines';

/** More dots than this say nothing a number does not say better. */
export const MOST_DOTS = 20;

const times = (n: number) => (n === 1 ? 'once' : `${n} times`);

/** Whether any row draws dots, so "One dot is one payment" is said only then. */
export const hasDots = (rows: InsightsAmount[]) => rows.some((r) => r.count != null && r.count <= MOST_DOTS);

/** Small payments by payee, one dot for each payment. A screen reader gets a sentence instead of dots. */
export function PaymentDots({ rows, tones }: { rows: InsightsAmount[]; tones: LineTones }) {
  const largeText = useLargeFontScale();
  return (
    <View>
      {rows.map((row, i) => (
        <View
          key={`${row.name}|${i}`} accessible style={styles.row}
          accessibilityLabel={`${row.name}, ${row.count === null ? '' : `${row.count} payment${row.count === 1 ? '' : 's'}, `}${rupees(row.amount)}`}
        >
          <View style={[styles.words, largeText && styles.stacked]}>
            <Text style={[typography.labelM, !largeText && styles.name, { color: tones.ink }]}>
              {row.name}
              {row.count !== null ? <Text style={[typography.bodyS, { color: tones.soft }]}>{`  ${times(row.count)}`}</Text> : null}
            </Text>
            <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: tones.out }]}>{rupees(row.amount)}</Text>
          </View>
          {row.count !== null && row.count <= MOST_DOTS ? (
            <View testID="dots" style={styles.dots}>
              {Array.from({ length: row.count }, (_, d) => <View key={d} style={[styles.dot, { backgroundColor: tones.dot }]} />)}
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: spacing.sm, gap: 6 },
  words: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.ms },
  stacked: { flexDirection: 'column', gap: 0 },
  name: { flex: 1 },
  dots: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  dot: { width: 12, height: 12, borderRadius: 6 },
});
