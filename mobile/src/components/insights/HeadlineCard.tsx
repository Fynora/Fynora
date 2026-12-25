import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { InsightsPage } from '../../api/endpoints';
import { FLOW_TONES } from '../../lib/heroTones';
import { monthName, monthsList, rupees } from '../../lib/insightsPage';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList } from '../../navigation/types';
import { spacing } from '../../theme';
import { HeroText } from '../moneyFlow/HeroText';
import { HeroButton, HeroLink, HeroPanel } from '../moneyFlow/MoneyFlowHero';
import { PaymentDots, hasDots } from './PaymentDots';
import { HERO_LINES } from './PaymentLines';
import { StepBars } from './StepBars';
import type { TrackInsights } from './useInsightsEvents';

/** The month's total and what it was compared with, in the server's own figures. */
function under(page: InsightsPage): string | null {
  const { comparison: c, month, smallPayments } = page;
  if (!month) return null;
  if (page.state === 'FIRST') {
    if (smallPayments) return `${smallPayments.detail} In all, ${rupees(page.total)} went out.`;
    return page.headline.includes(rupees(page.total)) ? null : `In all, ${rupees(page.total)} went out.`;
  }
  if (!c) return null;
  const before = c.months.length === 1
    ? `${monthName(c.months[0], month)} was ${rupees(c.average)}.`
    : `${monthsList(c.months, month)} averaged ${rupees(c.average)} a month.`;
  const out = `${rupees(page.total)} went out in ${monthName(month)}.`;
  if (!c.cardBillsNote) return `${out} ${before}`;
  // The comparison leaves card bills out, so the total and the compared figure can differ.
  const without = Math.round(page.total) === Math.round(c.current) ? '' : ` Without them it was ${rupees(c.current)}.`;
  return `${out} ${c.cardBillsNote}${without} ${before}`;
}

interface Props {
  page: InsightsPage;
  onMonth: (month: string) => void;
  onImport: () => void;
  track: TrackInsights;
}

/** The month in one sentence with its reason, and under it what moved it. */
export function HeadlineCard({ page, onMonth, onImport, track }: Props) {
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const { state, month, comparison, smallPayments, fullMonth, fullMonthNote } = page;
  const sub = under(page);
  let below: ReactNode = null;
  if (month && comparison && comparison.steps.length > 0) below = <StepBars key={month} comparison={comparison} month={month} track={track} />;
  else if (state === 'FIRST' && smallPayments) {
    below = (
      <View style={styles.dots}>
        {hasDots(smallPayments.rows) ? <HeroText type="bodyS" tone="soft">One dot is one payment</HeroText> : null}
        <PaymentDots rows={smallPayments.rows} tones={HERO_LINES} />
      </View>
    );
  }
  function openReports(of: string) {
    trackNavigation('reports', 'contextual');
    // initial: false keeps the More menu underneath, so Back has somewhere to go.
    navigation.navigate('More', { screen: 'Reports', params: { month: of, nonce: Date.now() }, initial: false });
  }
  return (
    <HeroPanel>
      <HeroText accessibilityRole="header" type="screenTitle" tone="text">
        {page.headlineReason ? `${page.headline} ${page.headlineReason}` : page.headline}
      </HeroText>
      {sub ? <HeroText tone="soft" style={styles.sub}>{sub}</HeroText> : null}
      {fullMonth && fullMonthNote ? (
        <View style={styles.sub}>
          <HeroText tone="soft">{fullMonthNote}</HeroText>
          <HeroLink label={`See ${monthName(fullMonth, month ?? fullMonth)}`} onPress={() => onMonth(fullMonth)} />
        </View>
      ) : null}
      {month === null ? <HeroButton label="Import a statement" onPress={onImport} />
        : state !== 'EMPTY' ? <HeroLink label={`See ${monthName(month)} in Reports`} onPress={() => openReports(month)} /> : null}
      {below}
    </HeroPanel>
  );
}

/** The card while the page is read, and when it could not be. */
export function HeadlineWaiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (failed) {
    return (
      <HeroPanel>
        <HeroText accessibilityRole="alert" type="numberM" tone="text">{"We couldn't load your insights."}</HeroText>
        <HeroText>Check your connection and try again.</HeroText>
        <HeroButton label="Try again" onPress={onRetry} />
      </HeroPanel>
    );
  }
  return (
    <HeroPanel>
      <View accessible accessibilityLabel="Loading your insights">
        <View style={[styles.wait, { width: '90%' }]} />
        <View style={[styles.wait, { width: '60%' }]} />
        <View style={[styles.wait, styles.waitBars]} />
      </View>
    </HeroPanel>
  );
}

const styles = StyleSheet.create({
  sub: { marginTop: spacing.ms },
  dots: { marginTop: spacing.sm },
  wait: { height: 26, borderRadius: 6, marginBottom: spacing.sm, backgroundColor: FLOW_TONES.wait },
  waitBars: { height: 160, marginTop: spacing.ms, marginBottom: 0 },
});
