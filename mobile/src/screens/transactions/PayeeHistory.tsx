import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { TextLink } from '../../components/sheet/SheetParts';
import { formatDate } from '../../lib/calendar';
import { rupees } from '../../lib/rupees';
import { barsOf } from '../../lib/summaryBars';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Transaction } from '../../types';
import { Part } from './Parts';
import { totalsQuery } from './useLedgerTotals';

const HEIGHT = 44;

/** How often and how much with this payee, the way this payment went. Nothing is shown for one payment, or when the
 *  totals could not be read. */
export function PayeeHistory({ payment: t, title, disabled, onSeeAll }: { payment: Transaction; title: string; disabled: boolean; onSeeAll: () => void }) {
  const c = useTheme();
  const { data } = useQuery(totalsQuery('month', { payeeOf: t.id }));
  if (!data || data.count < 2) return null;
  const received = t.type === 'INCOME';
  const sum = received ? data.received : data.spending;
  const { bars } = barsOf(data, 'month', {}, received ? 'received' : 'spending');
  const month = t.date.slice(0, 7);
  return (
    <Part title="With this payee">
      <Text style={[typography.labelM, { color: c.ink }]}>
        {`${data.count.toLocaleString('en-IN')} payments${sum > 0 ? `, ${rupees(sum)} ${received ? 'received' : 'spent'}` : ''}`}
      </Text>
      {sum > 0 && bars.length > 1 ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.bars}>
            {bars.map((b) => (
              <View key={b.period} testID={`payee-month-${b.period}`} style={styles.slot}>
                <View
                  style={[styles.bar, {
                    height: Math.max(b.height * HEIGHT, b.height > 0 ? 4 : 2),
                    backgroundColor: b.period === month ? c.ink : withAlpha(c.ink, b.height > 0 ? 0.5 : 0.2),
                  }]}
                />
              </View>
            ))}
          </View>
          <View style={styles.ends}>
            {[bars[0], bars[bars.length - 1]].map((b) => (
              <Text key={b.period} maxFontSizeMultiplier={1.6} style={[typography.caption, { color: c.mutedInk }]}>{formatDate(`${b.period}-01`, { month: 'short', year: 'numeric' })}</Text>
            ))}
          </View>
        </View>
      ) : null}
      <TextLink label="See all" spoken={`See all payments ${received ? 'from' : 'to'} ${title}`} disabled={disabled} onPress={onSeeAll} />
    </Part>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', alignItems: 'flex-end', height: HEIGHT, gap: spacing.xs },
  slot: { flex: 1, maxWidth: 40 },
  bar: { borderRadius: 3 },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
});
