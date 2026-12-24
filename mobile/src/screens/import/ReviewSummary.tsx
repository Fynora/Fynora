import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Card } from '../../components/Card';
import { fmtDate, fmtStatementBalance } from '../../lib/format';
import { spacing, typography, useTheme } from '../../theme';
import type { StagedRow } from '../../types';

/**
 * The top of the Import check step (spec 2026-11-02, Step 2): the dates this statement covers, and
 * what will be imported from it. The count and totals follow every answer below. Income in green,
 * expenses in red, as everywhere else in the app.
 */
export function ReviewSummary({
  name, masked, periodStart, periodEnd, rows, included, children,
}: {
  name: string;
  masked: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  rows: StagedRow[];
  included: boolean[];
  /** The account it goes into, when that needs no form. */
  children?: ReactNode;
}) {
  const c = useTheme();
  let inTotal = 0;
  let outTotal = 0;
  let count = 0;
  rows.forEach((row, i) => {
    if (!included[i]) return;
    count += 1;
    if (row.type === 'INCOME') inTotal += Math.abs(row.amount);
    else outTotal += Math.abs(row.amount);
  });
  const period = periodStart && periodEnd ? `${fmtDate(periodStart) ?? periodStart} to ${fmtDate(periodEnd) ?? periodEnd}` : null;

  return (
    <Card testID="review-summary">
      <Text style={[typography.cardTitle, { color: c.ink }]}>{period ?? name}</Text>
      {masked ? <Text style={[typography.bodyM, { color: c.mutedInk }]}>{period ? `${name} ${masked}` : masked}</Text> : null}
      <Text style={[typography.bodyM, { color: c.mutedInk }]}>
        {`To be imported: ${count} transaction${count === 1 ? '' : 's'}`}
      </Text>
      <View style={styles.totals}>
        <Text style={[typography.labelM, { color: c.successInk }]}>{`In ${fmtStatementBalance(inTotal)}`}</Text>
        <Text style={[typography.labelM, { color: c.dangerInk }]}>{`Out ${fmtStatementBalance(outTotal)}`}</Text>
      </View>
      {children}
    </Card>
  );
}

const styles = StyleSheet.create({
  totals: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, marginTop: spacing.xs },
});
