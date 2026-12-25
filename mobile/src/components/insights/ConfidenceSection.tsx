import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/endpoints';
import { monthLabelLong } from '../../lib/format';
import { healthBarColor, healthLabelInk, scoreLabel } from '../../lib/health';
import { spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { ProgressBar } from '../ProgressBar';

interface Confidence { score: number; count: number; month: string }

/**
 * How sure Fynora was, on average, about the categories it chose in the newest month with data. Null while it
 * is read, and for a handful of payments, which the server gives no score.
 */
export function useConfidence(): Confidence | null {
  // The Dashboard's own cache entry, so opening both tabs costs one request.
  const { data } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const score = data?.categorizationConfidenceScore;
  if (data == null || score == null || !data.reportingMonth) return null;
  return { score, count: data.categorizationConfidenceTransactionCount, month: data.reportingMonth };
}

export function ConfidenceSection({ score, count, month }: Confidence) {
  const c = useTheme();
  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title="How sure the categories are" />
      <View style={styles.row}>
        <Text style={[typography.numberM, { color: c.ink }]}>{score}</Text>
        <Text style={[typography.bodyS, styles.outOf, { color: c.mutedInk }]}>out of 100</Text>
        <Text style={[typography.labelS, { color: healthLabelInk(score, c) }]}>{scoreLabel(score)}</Text>
      </View>
      <ProgressBar pct={score} color={healthBarColor(score, c)} />
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>
        {`Based on ${count} automatically categorized transaction${count === 1 ? '' : 's'} in ${monthLabelLong(month)}`}
      </Text>
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  outOf: { flex: 1 },
});
