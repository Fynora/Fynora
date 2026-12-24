import { StyleSheet, Text, View } from 'react-native';
import { Card } from '../../components/Card';
import { fmtDate, fmtStatementBalance } from '../../lib/format';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, useTheme } from '../../theme';
import type { StagedRow } from '../../types';

/**
 * The first few transactions with nothing to ask about, always in view on the Import check step so
 * the amounts can be compared with the statement before importing. "View all" opens the full cards.
 */
export function ReadyPreview({ rows, included, indexes }: { rows: StagedRow[]; included: boolean[]; indexes: number[] }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  return (
    <Card testID="ready-preview">
      <Text style={[styles.hint, { color: c.mutedInk }]}>Check that the amounts match your statement.</Text>
      {indexes.map((i) => {
        const row = rows[i];
        const income = row.type === 'INCOME';
        return (
          <View key={i} accessible style={[styles.row, largeText && styles.stacked, { borderTopColor: c.border }]}>
            <View style={largeText ? null : styles.main}>
              <Text style={[styles.name, { color: c.ink }]} numberOfLines={largeText ? undefined : 2}>{row.description || 'Transaction'}</Text>
              <Text style={[styles.date, { color: c.mutedInk }]}>
                {`${fmtDate(row.date) ?? row.date}${included[i] ? '' : ' · Left out'}`}
              </Text>
            </View>
            <Text style={[styles.amount, { color: income ? c.successInk : c.dangerInk }]}>
              {income ? '+' : '-'}{fmtStatementBalance(Math.abs(row.amount))}
            </Text>
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  hint: { fontSize: 13, lineHeight: 19, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  main: { flex: 1 },
  name: { fontSize: 14, fontWeight: '500' },
  date: { fontSize: 12, marginTop: 2 },
  amount: { fontSize: 14, fontWeight: '700' },
});
