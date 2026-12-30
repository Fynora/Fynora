import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { HeroText } from '../../components/moneyFlow/HeroText';
import { HeroLink, HeroPanel } from '../../components/moneyFlow/MoneyFlowHero';
import { rupees } from '../../components/moneyFlow/rupees';
import { datesLine, incompleteLabel } from '../../lib/accountWords';
import { isBalanceUnknown } from '../../lib/amountOwed';
import { WHOLE_AMOUNT } from '../../lib/useLargeFontScale';
import { FLOW_TONES } from '../../lib/heroTones';
import { spacing } from '../../theme';
import type { Account, DashboardSummary } from '../../types';

const isCard = (a: Account) => a.accountType === 'CREDIT_CARD';
const total = (accounts: Account[]) => accounts.reduce((sum, a) => sum + a.balance, 0);
const nothingKnown = (accounts: Account[]) => accounts.length > 0 && accounts.every(isBalanceUnknown);

/**
 * All accounts together. Every figure is the Dashboard's own (`summary`) and none is added up here, so the two
 * screens can't disagree. The bars only show how the balances listed compare.
 */
export function NetWorthCard({ accounts, summary, holdings, failed, today, onChoose, onRetry }: {
  accounts: Account[];
  summary: DashboardSummary | undefined;
  /** How many investments there are. */
  holdings: number;
  /** The summary could not be read, and there is no earlier one. */
  failed: boolean;
  today: string;
  onChoose: (id: string) => void;
  onRetry: () => void;
}) {
  if (!summary) {
    return failed ? (
      <HeroPanel>
        <Title />
        <HeroText accessibilityRole="alert" style={styles.line}>{"We couldn't load your net worth."}</HeroText>
        <HeroLink label="Try again" onPress={onRetry} />
      </HeroPanel>
    ) : <View accessible accessibilityLabel="Loading your net worth"><NetWorthWaiting /></View>;
  }

  const known = accounts.filter((a) => !isBalanceUnknown(a));
  const firstUnknown = accounts.find(isBalanceUnknown);
  const [money, cards] = [accounts.filter((a) => !isCard(a)), accounts.filter(isCard)];
  const drawn = known.filter((a) => a.balance > 0);
  const [moneyBars, cardBars] = [drawn.filter((a) => !isCard(a)), drawn.filter(isCard)];
  const investments = summary.totalAssets - summary.currentBalance;
  const scale = Math.max(total(moneyBars), total(cardBars), investments, 1);

  const leftMoney = summary.accountsWithUnknownBalance ?? 0;
  const leftCards = summary.cardsWithUnknownAmountOwed ?? 0;
  const incomplete = incompleteLabel(leftMoney, leftCards);
  const dates = datesLine(accounts, today);
  const oldest = dates?.oldest;

  const bar = (key: string, amount: number, testID: string, colour: string) => (
    <View key={key} testID={testID} style={[styles.bar, { width: `${(amount / scale) * 100}%`, backgroundColor: colour }]} />
  );

  return (
    <HeroPanel>
      <Title />
      {/* With no balance known at all, the server's 0 would read as an empty account. */}
      <HeroText type="numberL" tone="text" numberOfLines={1} adjustsFontSizeToFit style={styles.figure}>
        {known.length === 0 && holdings === 0 ? 'Not known' : rupees(summary.netWorth)}
      </HeroText>
      {incomplete ? <Incomplete label={incomplete} onPress={firstUnknown && (() => onChoose(firstUnknown.id))} /> : null}
      {dates ? <HeroText tone="soft" style={styles.line}>{oldest ? dates.recorded : `${dates.recorded} ${dates.ending}`}</HeroText> : null}
      {oldest ? (
        <Pressable onPress={() => onChoose(oldest.id)} accessibilityRole="button" style={styles.oldest}>
          <HeroText tone="soft"><HeroText type="labelM" tone="text" style={styles.underlined}>{oldest.name}</HeroText> {dates.ending}</HeroText>
        </Pressable>
      ) : null}

      {money.length > 0 ? (
        <Lane name="In your accounts" amount={nothingKnown(money) ? 'Not known' : rupees(summary.currentBalance)} left={nothingKnown(money) ? 0 : leftMoney}>
          {moneyBars.map((a, i) => bar(a.id, a.balance, 'bar-money', i % 2 ? FLOW_TONES.soft : FLOW_TONES.text))}
        </Lane>
      ) : null}
      {holdings > 0 ? (
        <Lane name="Investments" amount={rupees(investments)}>
          {investments > 0 ? bar('investments', investments, 'bar-invested', FLOW_TONES.in) : null}
        </Lane>
      ) : null}
      {cards.length > 0 ? (
        <Lane
          name="Owed on cards" left={nothingKnown(cards) ? 0 : leftCards} owed={summary.totalLiabilities > 0 && !nothingKnown(cards)}
          amount={nothingKnown(cards) ? 'Not known' : summary.totalLiabilities < 0 ? `${rupees(-summary.totalLiabilities)} in credit` : rupees(-summary.totalLiabilities)}
        >
          {cardBars.map((a) => bar(a.id, a.balance, 'bar-owed', FLOW_TONES.over))}
        </Lane>
      ) : null}
    </HeroPanel>
  );
}

const Title = () => <HeroText type="labelM" tone="soft" accessibilityRole="header">Net worth</HeroText>;

/** What the total leaves out. Without an account to open it is only words. */
function Incomplete({ label, onPress }: { label: string; onPress?: () => void }) {
  const words = (
    <>
      <Ionicons name="alert-circle-outline" size={16} color={FLOW_TONES.warn} />
      <HeroText type="labelM" tone="warn" style={styles.shrink}>{label}</HeroText>
    </>
  );
  if (!onPress) return <View style={styles.incomplete}>{words}</View>;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.incomplete, styles.pill]}>{words}</Pressable>;
}

/** One kind of money: its amount, and its accounts as bars. The bars are only a picture. */
function Lane({ name, amount, left = 0, owed = false, children }: { name: string; amount: string; left?: number; owed?: boolean; children: ReactNode }) {
  return (
    <View accessible accessibilityLabel={`${name}, ${amount}${left > 0 ? `, ${left} not known` : ''}`} style={styles.lane}>
      <View style={styles.laneWords}>
        <HeroText style={styles.shrink}>{name}{left > 0 ? <HeroText tone="warn">{`  ${left} not known`}</HeroText> : null}</HeroText>
        <HeroText type="labelM" tone={owed ? 'over' : 'text'} {...WHOLE_AMOUNT}>{amount}</HeroText>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.track}>{children}</View>
    </View>
  );
}

/** The card's shape before its figures are there. The screen's own loading shape has it too. */
export function NetWorthWaiting() {
  return (
    <HeroPanel>
      <View style={[styles.wait, styles.waitTitle]} />
      <View style={[styles.wait, styles.waitFigure]} />
      <View style={[styles.wait, styles.waitDates]} />
      {[0, 1].map((i) => <View key={i} style={[styles.wait, styles.waitLane]} />)}
    </HeroPanel>
  );
}

const styles = StyleSheet.create({
  figure: { marginTop: spacing.xs },
  line: { marginTop: spacing.sm },
  shrink: { flexShrink: 1 },
  underlined: { textDecorationLine: 'underline' },
  incomplete: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs, marginTop: spacing.sm },
  pill: { minHeight: 44, borderRadius: 22, paddingHorizontal: spacing.ms, paddingVertical: spacing.xs, borderWidth: 1, borderColor: FLOW_TONES.warn },
  oldest: { minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  lane: { marginTop: spacing.ms },
  laneWords: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.ms },
  track: { flexDirection: 'row', gap: 2, height: 10, marginTop: 6, borderRadius: 5, overflow: 'hidden', backgroundColor: FLOW_TONES.wait },
  // The gaps between bars come out of the bars, so a full lane still fits.
  bar: { height: '100%', minWidth: 4, flexShrink: 1 },
  wait: { backgroundColor: FLOW_TONES.wait, borderRadius: 6 },
  waitTitle: { height: 18, width: '30%' },
  waitFigure: { height: 28, width: '55%', marginTop: spacing.sm },
  waitDates: { height: 36, width: '90%', marginTop: spacing.sm },
  waitLane: { height: 34, marginTop: spacing.ms },
});
