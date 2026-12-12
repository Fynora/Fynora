import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../../api/endpoints';
import { monthLabelLong } from '../../lib/format';
import { healthBarColor, healthLabelInk, scoreLabel } from '../../lib/health';
import { spacing, typography, useTheme } from '../../theme';
import { Card, SectionHeading } from '../Card';
import { ProgressBar } from '../ProgressBar';

/**
 * How sure Fynora was, on average, about the categories it chose in the newest month with data. It
 * does not follow the month picked above, so it names its own. The server sends no score for a
 * handful of payments, and then nothing is shown.
 */
export function ConfidenceSection() {
  const c = useTheme();
  // The Dashboard's own cache entry, so opening both tabs costs one request.
  const { data } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const score = data?.categorizationConfidenceScore;
  if (data == null || score == null || !data.reportingMonth) return null;
  const count = data.categorizationConfidenceTransactionCount;
  return (
    <View style={styles.section}>
      <SectionHeading title="How sure the categories are" />
      <Card style={styles.card}>
        <View style={styles.row}>
          <Text style={[typography.numberM, { color: c.ink }]}>{score}</Text>
          <Text style={[typography.bodyS, styles.outOf, { color: c.mutedInk }]}>out of 100</Text>
          <Text style={[typography.labelS, { color: healthLabelInk(score, c) }]}>{scoreLabel(score)}</Text>
        </View>
        <ProgressBar pct={score} color={healthBarColor(score, c)} />
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>
          {`Based on ${count} automatically categorized transaction${count === 1 ? '' : 's'} in ${monthLabelLong(data.reportingMonth)}`}
        </Text>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: spacing.md },
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  outOf: { flex: 1 },
});
