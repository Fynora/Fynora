import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View, type TextInstance } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { passApi, type PassAnswer, type PassAnswerDetail, type PassQuestion } from '../api/endpoints';
import { Button } from '../components/Button';
import { GlassScreen } from '../components/GlassScreen';
import { fmtCurrency } from '../lib/format';
import { trackNavigation } from '../lib/trackNavigation';
import type { AppTabParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';
import { fonts } from '../theme/fonts';
import { spacing, typography, useTheme } from '../theme';
import { Ivory, PAPER_INK, PAPER_MUTED } from './PassCard';
import { dayAndMonth, periodText } from './passCopy';

const LEAD: Record<PassQuestion, string> = {
  SMALL_PAYMENTS: 'Small payments added up to',
  WHERE_IT_WENT: 'Most of the money went to',
  EATING_OUT: 'Eating out cost you',
};
const NOT_CERTAIN: Record<PassQuestion, string> = {
  SMALL_PAYMENTS: 'It has too few small payments to say.',
  WHERE_IT_WENT: 'We could not sort enough of its payments.',
  EATING_OUT: 'We found too few meals and orders to say.',
};
const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;

/** The line under the figure. */
function detail(question: PassQuestion, a: PassAnswerDetail): string {
  const count = a.count ?? 0;
  if (question === 'SMALL_PAYMENTS') return `${many(count, 'payment', 'payments')} under ₹200.`;
  if (question === 'EATING_OUT') return `${many(count, 'order or meal', 'orders and meals')}.`;
  return `${fmtCurrency(a.amount ?? 0)} in ${many(count, 'payment', 'payments')}.`;
}

/** What is certain about any statement: the total, how many payments and the largest. */
function totals(a: PassAnswerDetail): string {
  if (a.payments === 0) return 'No payments out in this statement.';
  const largest = a.largest === null ? ''
    : ` The largest was ${fmtCurrency(a.largest)}${a.largestOn ? ` on ${dayAndMonth(a.largestOn)}` : ''}.`;
  return `${many(a.payments, 'payment', 'payments')}.${largest}`;
}

/**
 * The opened answer, the same words as the web's (frontend/src/sealed-pass/PassAnswerView.tsx). `details` is
 * the way back to the import's own result, right after saving; there it is the whole screen, with no header.
 */
export function PassAnswerView({ data, details }: { data: PassAnswer; details?: ReactNode }) {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const { data: mine } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const heading = useRef<TextInstance>(null);
  useEffect(() => {
    if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
  }, []);
  const { question, answer, from, to } = data;
  if (!question || !answer) return null;
  const { certain } = answer;
  const share = certain && answer.sharePct !== null ? answer.sharePct : null;
  const period = periodText(from, to);
  const sender = mine?.received?.senderFirstName;
  const category = certain && answer.categoryId ? { categoryId: answer.categoryId, categoryName: answer.categoryName ?? undefined } : null;

  function seePayments() {
    trackNavigation('transactions', 'contextual');
    const nonce = Date.now();
    if (!category && !(from && to)) {
      navigation.navigate('Transactions', { everything: nonce });
      return;
    }
    navigation.navigate('Transactions', { filters: {
      ...category,
      ...(from && to ? { dateFrom: from, dateTo: to } : {}),
      label: [category?.categoryName, period].filter(Boolean).join(', '),
      nonce,
    } });
  }

  return (
    <GlassScreen style={styles.flex}>
      <TabScrollView testID="pass-answer" scrollIndicatorInsets={{ bottom: tabBar }}
        contentContainerStyle={padForTabBar([styles.content, details !== undefined && { paddingTop: insets.top + spacing.md }], tabBar)}>
        <View>
          <Text ref={heading} accessibilityRole="header" style={[typography.screenTitle, { color: c.ink }]}>
            {certain ? 'Here is your answer' : "This statement can't answer that well"}
          </Text>
          {certain ? null : (
            <Text style={[typography.bodyM, styles.under, { color: c.muted }]}>{`${NOT_CERTAIN[question]} Here is what we know for certain.`}</Text>
          )}
        </View>
        <View style={styles.paper}>
          <Ivory />
          <Text style={styles.line}>{certain ? LEAD[question] : 'You spent'}</Text>
          <Text style={styles.figure} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.3}>
            {!certain ? fmtCurrency(answer.totalSpent)
              : question === 'WHERE_IT_WENT' ? answer.categoryName : fmtCurrency(answer.amount ?? 0)}
          </Text>
          <Text style={styles.line}>{certain ? detail(question, answer) : totals(answer)}</Text>
          {share !== null ? (
            <>
              <View style={styles.bar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <View style={[styles.barFill, { width: `${Math.min(100, Math.max(1, share))}%` }]} />
              </View>
              <Text style={styles.line}>{`${share < 1 ? 'Less than 1' : Math.round(share)}% of the ${fmtCurrency(answer.totalSpent)} you spent`}</Text>
            </>
          ) : null}
          <View style={styles.notes}>
            {period ? <Text style={styles.note}>{`In this statement, ${period}.`}</Text> : null}
            {certain ? <Text style={styles.note}>Fynora sorts payments by name and can get some wrong.</Text> : null}
          </View>
        </View>
        {data.plusGiven && (data.plusUntil || data.plusWaiting) ? (
          <Text style={[typography.bodyM, { color: c.ink }]}>
            {data.plusWaiting
              ? 'Your free days of Plus start when your current plan ends. Nothing to do now.'
              : `You have Plus until ${dayAndMonth(data.plusUntil)}. Free, from ${sender ? `${sender}'s` : "a friend's"} pass. Nothing to cancel.`}
          </Text>
        ) : null}
        <View style={styles.buttons}>
          <Button label={category ? 'See these payments' : 'See the whole statement'} onPress={seePayments} />
          {details}
          <Button label="Send a question to someone else" variant="secondary" onPress={() => {
            trackNavigation('referrals', 'contextual');
            navigation.navigate('More', { screen: 'Referrals', initial: false });
          }} />
        </View>
      </TabScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.md, gap: spacing.md },
  under: { marginTop: spacing.xs },
  // Ivory in both themes, like the pass it came out of.
  paper: { borderRadius: 18, overflow: 'hidden', paddingVertical: 24, paddingHorizontal: 22, backgroundColor: '#F1E9DB' },
  line: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: PAPER_INK },
  figure: { fontFamily: fonts.display, fontSize: 44, lineHeight: 52, letterSpacing: -1.5, marginVertical: spacing.xs, color: PAPER_INK },
  bar: { height: 10, borderRadius: 5, overflow: 'hidden', marginTop: 18, marginBottom: spacing.sm, backgroundColor: '#1D202724' },
  barFill: { height: '100%', borderRadius: 5, backgroundColor: PAPER_INK },
  notes: { marginTop: spacing.md, gap: spacing.xs },
  note: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: PAPER_MUTED },
  buttons: { gap: 12 },
});
