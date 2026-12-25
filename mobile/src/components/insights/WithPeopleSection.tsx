import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { peopleApi, type PersonBalance } from '../../api/endpoints';
import { fmtCurrency } from '../../lib/format';
import { expectedPartsDue, expectedSharesIn, waitingReimbursementsDue, withPeople } from '../../lib/insightsFeed';
import { AMOUNT_MAX_SCALE, useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { Row } from '../moneyFlow/Section';

/**
 * "With people" (spec §7): one balance per person, both directions, a tap for that person's page; then the
 * shares expected in, the unpaid parts of split bills and office reimbursements still waiting. Family is never
 * listed. Absent with nothing to show, or on a server without it.
 */
export function WithPeopleSection({ onOpenPerson }: { onOpenPerson: (person: PersonBalance) => void }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  const peopleQ = useQuery({ queryKey: ['people'], queryFn: () => peopleApi.list(), retry: false });
  const suggestionsQ = useQuery({ queryKey: ['people', 'suggestions'], queryFn: () => peopleApi.suggestions(), retry: false });
  const { owedToYou, youOwe } = useMemo(() => withPeople(peopleQ.data ?? []), [peopleQ.data]);
  const expected = useMemo(() => [
    ...expectedSharesIn(suggestionsQ.data?.expected ?? []),
    ...expectedPartsDue(suggestionsQ.data?.expectedParts ?? []),
    ...waitingReimbursementsDue(suggestionsQ.data?.waitingReimbursements ?? []),
  ], [suggestionsQ.data]);
  if (owedToYou.length === 0 && youOwe.length === 0 && expected.length === 0) return null;

  const heading = (title: string) => (
    <Text accessibilityRole="header" style={[typography.labelS, styles.sideTitle, { color: c.mutedInk }]}>{title}</Text>
  );
  function side(title: string, people: PersonBalance[], theyOwe: boolean) {
    if (people.length === 0) return null;
    return (
      <View>
        {heading(title)}
        {people.map((p) => {
          const amount = fmtCurrency(Math.abs(p.owedToUser));
          return (
            <Pressable
              key={p.personKey}
              onPress={() => onOpenPerson(p)}
              accessibilityRole="button"
              accessibilityLabel={theyOwe ? `${p.label} owes you ${amount}` : `You owe ${p.label} ${amount}`}
              style={styles.row}
            >
              <View testID="person-line" style={[styles.words, largeText && styles.stacked]}>
                <Text style={[typography.labelM, !largeText && styles.name, { color: c.ink }]}>{p.label}</Text>
                <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: theyOwe ? c.successInk : c.dangerInk }]}>{amount}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <DashboardCard>
      <DashboardSectionHeader title="With people" />
      {side('Owed to you', owedToYou, true)}
      {side('You owe', youOwe, false)}
      {expected.length > 0 ? (
        <View>
          {heading('Expected in')}
          {expected.map((e, i) => (
            <Row key={e.key} first={i === 0} oneStop>
              <View style={styles.expected}>
                <Text style={[typography.labelM, { color: c.ink }]}>{e.title}</Text>
                <Text style={[typography.bodyS, { color: e.late ? c.warningInk : c.mutedInk }]}>{e.when}</Text>
              </View>
              <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: c.successInk }]}>{`+${fmtCurrency(e.amount)}`}</Text>
            </Row>
          ))}
        </View>
      ) : null}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  sideTitle: { paddingTop: spacing.ms },
  // 44pt minimum touch target (Apple HIG).
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  words: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  name: { flex: 1 },
  expected: { flexGrow: 1, flexShrink: 1, gap: 2 },
});
