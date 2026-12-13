import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { healthImprovementSuggestion, healthLabelInk, scoreLabel } from '../../lib/health';
import { spacing, typography, useTheme } from '../../theme';
import type { DashboardSummary } from '../../types';
import { Button } from '../Button';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { Row, RowWords, TextLink } from './Section';
import { useDashboardLinks } from './useDashboardLinks';

/** The last score is the last one recorded, which can be older than last month, so no month is named. */
function change(delta: number): string {
  if (delta === 0) return 'the same as your last score';
  return `${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)} since your last score`;
}

/** Financial health in one line, opening into all five parts in place. */
export function HealthLine({ summary: s }: { summary: DashboardSummary }) {
  const c = useTheme();
  const go = useDashboardLinks();
  const [open, setOpen] = useState(false);
  if (!s.healthScoreAvailable || s.healthScore === null) {
    return (
      <DashboardCard style={styles.card}>
        <DashboardSectionHeader title="Financial health" />
        <Text style={[typography.bodyM, styles.waiting, { color: c.ink }]}>Import more transactions to see your score.</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{s.healthScoreTransactionCount} of {s.healthScoreMinTransactions} transactions</Text>
      </DashboardCard>
    );
  }
  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title="Financial health"
        accessory={<TextLink label={open ? 'Hide details' : 'See details'} expanded={open} onPress={() => setOpen((o) => !o)} />} />
      <View style={styles.score}>
        <Text style={[typography.numberL, { color: c.ink }]}>{s.healthScore}</Text>
        <View style={styles.label}>
          <Text style={[typography.labelM, { color: healthLabelInk(s.healthScore, c) }]}>{s.healthLabel ?? scoreLabel(s.healthScore)}</Text>
          {s.healthScoreDeltaVsLastMonth !== null ? (
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{change(s.healthScoreDeltaVsLastMonth)}</Text>
          ) : null}
        </View>
      </View>
      {open ? (
        <>
          {Object.entries(s.healthBreakdown).map(([part, score]) => (
            <Row key={part} testID={`health-factor-${part}`} first={false}>
              <RowWords title={part}
                detail={[s.healthBreakdownDetail[part], score === null ? '' : healthImprovementSuggestion(part, score)].filter(Boolean).join(' ')} />
              {score === null ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Not enough data yet</Text> : (
                <View style={styles.partScore}>
                  <Text style={[typography.numberS, { color: c.ink }]}>{Math.round(score)}</Text>
                  <Text style={[typography.bodyS, { color: healthLabelInk(score, c) }]}>{scoreLabel(score)}</Text>
                </View>
              )}
            </Row>
          ))}
          {s.healthTopOpportunityFactor && s.healthTopOpportunityPotentialGain !== null ? (
            <View style={styles.opportunity}>
              <Text style={[typography.bodyM, { color: c.ink }]}>
                Your {s.healthTopOpportunityFactor.toLowerCase()} is the biggest opportunity to improve: up to {s.healthTopOpportunityPotentialGain} points.
              </Text>
              <Button label="Create goal" variant="secondary" onPress={go.goals} />
            </View>
          ) : null}
        </>
      ) : null}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md },
  waiting: { marginTop: spacing.sm },
  score: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, paddingVertical: spacing.ms },
  label: { flexShrink: 1 },
  partScore: { alignItems: 'flex-end' },
  opportunity: { gap: spacing.ms, paddingTop: spacing.ms },
});
