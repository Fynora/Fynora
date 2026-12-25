import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { comingUp, paidRegularly } from '../../lib/insightsFeed';
import { monthName, rupees } from '../../lib/insightsPage';
import { dayMonth } from '../../lib/personSummary';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { Row, SectionFailed, TextLink } from '../moneyFlow/Section';

const SHOWN = 5;

interface Props {
  status: 'loading' | 'error' | 'ready';
  upcoming: ReturnType<typeof comingUp>;
  regular: ReturnType<typeof paidRegularly>;
  /** Today, YYYY-MM-DD. */
  today: string;
  /** The newest statement period end across the customer's accounts (YYYY-MM-DD), or null. */
  latestStatementEnd: string | null;
  onDismiss: (merchant: string) => void;
  onRetry: () => void;
}

type Regular = Props['regular']['rows'][number];
/** What stands under a regular payment's name. */
function notes({ item, rising }: Regular): string {
  const shared = item.yourShare != null && item.sharedWith != null;
  return [
    item.label,
    shared ? `your share of ${rupees(item.averageAmount)}, split with ${item.sharedWith}` : `seen ${item.occurrences} times`,
    ...(rising ? ['latest payment went up'] : []),
  ].join(', ');
}

/**
 * Repeating payments by their next expected date, and behind "See all" every one. The statements stop
 * somewhere, so a date already past may have been paid: it is greyed, says so, comes last and is left out of
 * the sum. The whole bill is shown, since that is what leaves the account.
 */
export function StillToGoOut({ status, upcoming, regular, today, latestStatementEnd, onDismiss, onRetry }: Props) {
  const c = useTheme();
  const [all, setAll] = useState(false);
  if (status === 'loading') return null;
  if (status === 'error') {
    return (
      <DashboardCard>
        <DashboardSectionHeader title="Still to go out" />
        <SectionFailed text="We couldn't load your repeating payments." onRetry={onRetry} />
      </DashboardCard>
    );
  }
  if (upcoming.rows.length === 0) return null;
  const rows = [...upcoming.rows.filter((r) => !r.past), ...upcoming.rows.filter((r) => r.past)].slice(0, SHOWN);
  const count = regular.rows.length;
  const muted = { color: c.mutedInk };
  return (
    <DashboardCard testID="still-to-go-out">
      <DashboardSectionHeader title="Still to go out" />
      {upcoming.stillToGoOut > 0 ? (
        <Text style={[typography.bodyM, styles.words, muted]}>
          {`Going by past payments, about ${rupees(upcoming.stillToGoOut)} before the end of ${monthName(today.slice(0, 7))}.`}
        </Text>
      ) : null}
      {rows.map(({ item, past }, i) => (
        <Row key={item.merchant} first={i === 0} oneStop testID="upcoming">
          <View style={styles.name}>
            <Text style={[typography.labelM, styles.payee, past ? muted : { color: c.ink }]}>{item.merchant}</Text>
            <Text style={[typography.bodyS, muted]}>
              {past ? `Expected around ${dayMonth(item.nextEstimate)}, may already be paid` : `Around ${dayMonth(item.nextEstimate)}`}
            </Text>
          </View>
          <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, past ? muted : { color: c.dangerInk }]}>{rupees(item.averageAmount)}</Text>
        </Row>
      ))}
      {rows.some((r) => r.past) ? (
        <Text style={[typography.bodyS, styles.words, muted]}>
          {latestStatementEnd
            ? `Your latest statement ends ${dayMonth(latestStatementEnd)}. Add a newer one to see which were paid.`
            : 'Add your latest statements to see which were paid.'}
        </Text>
      ) : null}
      <View style={[styles.foot, { borderTopColor: c.border }]}>
        <Text style={[typography.bodyM, styles.total, { color: c.ink }]}>
          {`${count} regular payment${count === 1 ? '' : 's'}, ${rupees(regular.monthlyTotal)} a month`}
        </Text>
        <TextLink label={all ? 'Hide' : 'See all'} spokenLabel={`${all ? 'Hide' : 'See all'} regular payments`} expanded={all} onPress={() => setAll(!all)} />
      </View>
      {all ? regular.rows.map((r, i) => (
        <View key={r.item.merchant} style={styles.regular}>
          <View style={styles.name}>
            <Row first={i === 0} oneStop testID="regular">
              <View style={styles.name}>
                <Text style={[typography.labelM, styles.payee, { color: c.ink }]}>{r.item.merchant}</Text>
                <Text style={[typography.bodyS, muted]}>{notes(r)}</Text>
              </View>
              <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: c.dangerInk }]}>{rupees(r.item.yourShare ?? r.item.averageAmount)}</Text>
            </Row>
          </View>
          <Pressable
            onPress={() => onDismiss(r.item.merchant)} accessibilityRole="button"
            accessibilityLabel={`Not recurring: dismiss ${r.item.merchant}`} style={styles.dismiss}
          >
            <Ionicons name="close" size={16} color={c.mutedInk} />
          </Pressable>
        </View>
      )) : null}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  words: { marginTop: spacing.sm },
  name: { flexGrow: 1, flexShrink: 1 },
  payee: { textTransform: 'capitalize' },
  foot: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.md,
    marginTop: spacing.sm, paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth,
  },
  total: { flexShrink: 1 },
  regular: { flexDirection: 'row', alignItems: 'center' },
  // Reaches the card's edge, so the mark lines up with nothing but keeps a full target.
  dismiss: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -spacing.ms },
});
