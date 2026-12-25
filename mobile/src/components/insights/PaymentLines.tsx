import { StyleSheet, Text, View } from 'react-native';
import type { InsightsPayment } from '../../api/endpoints';
import { FLOW_TONES } from '../../lib/heroTones';
import { rupees, signed } from '../../lib/insightsPage';
import { dayMonth } from '../../lib/personSummary';
import { AMOUNT_MAX_SCALE, useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography, type Palette } from '../../theme';

/** The colours a list is written in: on the dark headline card, or on a glass card. */
export interface LineTones { ink: string; soft: string; out: string; in: string; dot: string }
export const HERO_LINES: LineTones = {
  ink: FLOW_TONES.text, soft: FLOW_TONES.soft, out: FLOW_TONES.over, in: FLOW_TONES.in, dot: FLOW_TONES.over,
};
export const cardLines = (c: Palette): LineTones => ({
  ink: c.ink, soft: c.mutedInk, out: c.dangerInk, in: c.successInk, dot: c.danger,
});

/** The payments behind a figure. A refund is a negative amount: money that came in. */
export function PaymentLines({ payments, tones }: { payments: InsightsPayment[]; tones: LineTones }) {
  const largeText = useLargeFontScale();
  return (
    <View>
      {payments.map((p, i) => (
        <View key={`${p.id}|${i}`} accessible testID="payment-line" style={[styles.line, largeText && styles.stacked]}>
          <Text style={[typography.bodyS, styles.date, { color: tones.soft }]}>{dayMonth(p.date)}</Text>
          <Text style={[typography.bodyM, !largeText && styles.name, { color: tones.ink }]}>{p.name}</Text>
          <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.labelM, { color: p.amount < 0 ? tones.in : tones.out }]}>
            {p.amount < 0 ? signed(-p.amount) : rupees(p.amount)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: 6 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  date: { minWidth: 44 },
  name: { flex: 1 },
});
