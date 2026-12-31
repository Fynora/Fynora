import { useEffect, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, Text, View, type TextInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useQuery } from '@tanstack/react-query';
import { accountsApi, budgetsApi, goalsApi } from '../../api/endpoints';
import { notKnown } from '../../lib/accountWords';
import { isBalanceUnknown, leftOutNote } from '../../lib/amountOwed';
import { closestToLimit, wholePercent } from '../../lib/budgetPace';
import { budgetsQueryKey } from '../../lib/budgetsQueryKey';
import { currentYearMonth, monthLabelLong } from '../../lib/format';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import type { Account, DashboardSummary } from '../../types';
import { BankLogo } from '../BankLogo';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { SkeletonText } from '../skeletons/Skeletons';
import { HealthLine } from './HealthLine';
import { rupees } from './rupees';
import { Row, RowsLoading, RowWords, SectionFailed, TextLink } from './Section';
import { useDashboardLinks } from './useDashboardLinks';

const FILL_MS = 500;

/**
 * Where the customer stands now: net worth, accounts, budgets, goals and health. It takes no month,
 * so nothing the month above changes to can move it.
 */
export function TodayPart({ summary, failed = false, hasTransactions, needsYou, titleRef }: {
  /** Null until it has loaded, and when it failed: the accounts, budgets and goals come on their own. */
  summary: DashboardSummary | null; failed?: boolean; hasTransactions: boolean; needsYou: ReactNode;
  titleRef?: Ref<TextInstance>;
}) {
  const c = useTheme();
  const [month, year] = monthLabelLong(currentYearMonth()).split(' ');
  return (
    <View style={styles.today}>
      <Text ref={titleRef} accessibilityRole="header" style={[typography.numberM, { color: c.ink }]}>Where you stand today</Text>
      <Text style={[typography.bodyM, { color: c.mutedInk }]}>
        {`${new Date().getDate()} ${month} ${year}. Doesn't change with the month above.`}
      </Text>
      <NetWorth summary={summary} failed={failed} />
      {needsYou}
      <BudgetsAndGoals month={month} />
      {summary && hasTransactions ? <HealthLine summary={summary} /> : null}
    </View>
  );
}

/** A section's rows, or what stands in for them while they load, when they fail and when there are none. */
function Rows<T>({ query, what, empty, icon, children }: {
  query: { data: T[] | undefined; isError: boolean; fetchStatus: string; refetch: () => unknown };
  what: string; empty: string; icon?: 'lg'; children: (rows: T[]) => ReactNode;
}) {
  const c = useTheme();
  if (query.data) {
    return query.data.length > 0 ? <>{children(query.data)}</>
      : <Text style={[typography.bodyM, styles.none, { color: c.mutedInk }]}>{empty}</Text>;
  }
  // Held back because the phone is offline, it would otherwise load for ever.
  if (query.isError || query.fetchStatus === 'paused') return <SectionFailed text={`We couldn't load your ${what}.`} onRetry={() => void query.refetch()} />;
  return <RowsLoading label={`Loading ${what}`} count={2} icon={icon} />;
}

function NetWorth({ summary, failed }: { summary: DashboardSummary | null; failed: boolean }) {
  const c = useTheme();
  const go = useDashboardLinks();
  const largeText = useLargeFontScale();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const owed = (accounts.data ?? [])
    .filter((a) => a.accountType === 'CREDIT_CARD' && !isBalanceUnknown(a) && a.balance > 0)
    .reduce((sum, a) => sum + a.balance, 0);
  const note = summary && leftOutNote(summary.accountsWithUnknownBalance, summary.cardsWithUnknownAmountOwed);

  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title={failed && !summary ? 'Accounts' : 'Net worth'} actionLabel="See all"
        actionAccessibilityLabel="See all accounts" onAction={go.accounts} />
      {summary ? (
        <View style={styles.worth}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={[typography.numberL, { color: c.ink }]}>{rupees(summary.netWorth)}</Text>
          {Math.round(owed) > 0 ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>After {rupees(owed)} owed on cards</Text> : null}
          {note ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{note}</Text> : null}
        </View>
      ) : failed ? null : <SkeletonText size="heading" width="45%" style={styles.worth} />}
      <Rows query={{ ...accounts, data: accounts.data?.filter((a) => a.accountType !== 'INVESTMENT').slice(0, 4) }} what="accounts" icon="lg"
        empty="No bank accounts or cards yet.">
        {(rows) => rows.map((a, i) => (
          <Row key={a.id} first={i === 0}>
            {largeText ? null : <BankLogo bank={a.bank} size={40} />}
            <RowWords title={a.name} detail={a.accountNumberMasked || a.accountType.replace('_', ' ')} oneLine />
            {isBalanceUnknown(a) ? <BalanceNotKnown account={a} stacked={!largeText} onAdd={() => go.account(a.id)} /> : (
              <Text style={[typography.numberS, { color: c.ink }]}>
                {rupees(a.balance)}{a.accountType === 'CREDIT_CARD' && a.balance > 0 ? <Text style={[typography.bodyS, { color: c.mutedInk }]}> owed</Text> : null}
              </Text>
            )}
          </Row>
        ))}
      </Rows>
    </DashboardCard>
  );
}

/** In place of a figure. `stacked` puts "Add it" under the words: beside a name, one line left the name no room. */
function BalanceNotKnown({ account, stacked, onAdd }: { account: Account; stacked: boolean; onAdd: () => void }) {
  const c = useTheme();
  return (
    <View testID="balance-not-known" style={[styles.notKnown, stacked && styles.stacked]}>
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>{notKnown(account)}</Text>
      {/* The space around it makes the one line of text a 44 point target. */}
      <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add it" accessibilityHint={`Opens ${account.name}`} hitSlop={14}>
        <Text style={[typography.labelS, { color: c.primary }]}>Add it</Text>
      </Pressable>
    </View>
  );
}

function BudgetsAndGoals({ month }: { month: string }) {
  const c = useTheme();
  const go = useDashboardLinks();
  const budgets = useQuery({ queryKey: budgetsQueryKey(), queryFn: () => budgetsApi.list() });
  const goals = useQuery({ queryKey: ['goals'], queryFn: () => goalsApi.list() });
  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title={`${month}'s budgets, and goals`} />
      <Rows query={{ ...budgets, data: budgets.data && closestToLimit(budgets.data).slice(0, 3) }} what="budgets" empty="No budgets yet.">
        {(rows) => rows.map((b) => <Meter key={b.id} name={b.categoryName} now={b.spentThisMonth} target={b.monthlyLimit} limit />)}
      </Rows>
      <TextLink label={budgets.data?.length === 0 ? 'Set a budget' : 'See budgets'} onPress={go.budgets} />
      <View style={[styles.goals, { borderTopColor: c.border }]}>
        <Rows query={{ ...goals, data: goals.data?.slice(0, 2) }} what="goals" empty="No goals yet.">
          {(rows) => rows.map((g) => <Meter key={g.id} name={`Goal: ${g.name}`} now={g.currentAmount} target={g.targetAmount} />)}
        </Rows>
        <TextLink label={goals.data?.length === 0 ? 'Create a goal' : 'See goals'} onPress={go.goals} />
      </View>
    </DashboardCard>
  );
}

/** How far along a budget or a goal is. The bar stops at full; the share does not. */
function Meter({ name, now, target, limit = false }: { name: string; now: number; target: number; limit?: boolean }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  const share = target > 0 ? (now / target) * 100 : 0;
  const over = limit && now > target;
  const width = Math.max(0, Math.min(100, share));
  // It fills once, when it is first drawn. A later change slides there from where it stood.
  const filled = useSharedValue(0);
  useEffect(() => { filled.value = withTiming(width, { duration: FILL_MS }); }, [filled, width]);
  const fill = useAnimatedStyle(() => ({ width: `${filled.value}%` }));
  return (
    <View style={styles.meter}>
      <View style={styles.meterWords}>
        <Text numberOfLines={largeText ? 2 : 1} style={[typography.labelM, styles.meterName, { color: c.ink }]}>{name}</Text>
        <Text style={[typography.labelS, { color: over ? c.dangerInk : c.mutedInk }]}>{wholePercent(share / 100)}%</Text>
      </View>
      <View style={[styles.track, { backgroundColor: c.border }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.View style={[styles.fill, { backgroundColor: over ? c.danger : c.primary }, fill]} />
      </View>
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>{rupees(now)} of {rupees(target)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  today: { marginTop: spacing.xl },
  card: { marginTop: spacing.md },
  worth: { marginTop: spacing.sm, marginBottom: spacing.sm },
  notKnown: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  stacked: { flexDirection: 'column', alignItems: 'flex-end', flexWrap: 'nowrap', gap: spacing.xs, flexShrink: 1 },
  none: { paddingTop: spacing.ms },
  goals: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.xs, paddingTop: spacing.xs },
  meter: { paddingTop: spacing.ms, gap: 6 },
  meterWords: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm },
  meterName: { flex: 1 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
});
