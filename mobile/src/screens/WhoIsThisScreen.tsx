import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { transactionsApi } from '../api/endpoints';
import { Button } from '../components/Button';
import { Card, EmptyState } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { QuickSortPattern } from '../components/QuickSortPattern';
import { WhoStep } from '../components/WhoStep';
import { toUserMessage } from '../lib/apiError';
import { fmtCurrency } from '../lib/format';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { patternLine } from '../lib/payeePattern';
import type { MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { spacing, useTheme } from '../theme';
import type { CounterpartyWho, QuickSortQuestion, WhoQuestion } from '../types';

/** The pattern line reads a Quick sort question; a who question carries the same payee fields. */
function asPatternQuestion(w: WhoQuestion): QuickSortQuestion {
  return {
    id: w.anchorTransactionId, anchorTransactionId: w.anchorTransactionId, kind: 'SHOP', payee: w.payee,
    payments: w.payments, total: w.total, latestDate: w.latestDate, largeOneOff: false, currentCategory: null,
    answers: [], samples: w.samples, allPayments: w.allPayments, firstDate: w.firstDate,
    typicalLow: w.typicalLow, typicalHigh: w.typicalHigh, recent: w.recent,
  };
}

/**
 * "Tell us who" (who-is-this design, section 8.2) -- the web's WhoIsThisModal as a screen: the
 * month's payees nothing says who they are, one at a time, asking only who. An answer saves at
 * once; Not sure moves on for this visit only. The title and back button come from the stack's
 * native header (AppTabs), and Done at the end goes back too, so the screen is never a dead end.
 */
export function WhoIsThisScreen({ route, navigation }: {
  route: RouteProp<MoreStackParamList, 'WhoIsThis'>;
  navigation: { goBack: () => void };
}) {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const queryClient = useQueryClient();
  const { month } = route.params;
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whoQ = useQuery({ queryKey: ['quick-sort-who', month], queryFn: () => transactionsApi.quickSortWho(month, 0) });
  const questions = whoQ.data?.questions;
  const current = questions && index < questions.length ? questions[index] : undefined;

  async function pick(who: CounterpartyWho | null) {
    if (!current) return;
    setError(null);
    if (who) {
      setSaving(true);
      try {
        await transactionsApi.setCounterparty(current.anchorTransactionId, who);
        hapticSuccess();
        invalidateFinancialData(queryClient);
      } catch (e) {
        hapticError();
        setError(toUserMessage(e, "We couldn't save that. Please try again."));
        return;
      } finally {
        setSaving(false);
      }
    }
    setIndex((i) => i + 1);
  }

  return (
    <GlassScreen style={styles.glassRoot}>
      <ScrollView
        contentContainerStyle={padForTabBar([styles.content, { paddingTop: spacing.md, paddingBottom: spacing.lg }], tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}>
        {whoQ.isError ? <EmptyState message={toUserMessage(whoQ.error, "We couldn't load the payees. Please try again.")} /> : null}
        {current ? (
          <Card>
            <Text style={[styles.small, { color: c.mutedInk }]}>{index + 1} of {questions!.length}</Text>
            <Text style={[styles.payee, { color: c.ink }]}>{current.payee}</Text>
            {patternLine(asPatternQuestion(current))
              ? <QuickSortPattern key={current.anchorTransactionId} question={asPatternQuestion(current)} showWaiting={false} />
              : (
                <Text style={[styles.small, { color: c.mutedInk }]}>
                  {current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmtCurrency(current.total)}
                </Text>
              )}
            <WhoStep value={undefined} onPick={(w) => void pick(w)} disabled={saving} />
          </Card>
        ) : questions ? (
          <View style={styles.done}>
            <Text style={[styles.body, { color: c.ink }]}>That's everyone for this month.</Text>
            <Button label="Done" variant="secondary" onPress={() => navigation.goBack()} />
          </View>
        ) : null}
        {error ? <Text style={[styles.small, { color: c.dangerInk }]}>{error}</Text> : null}
      </ScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  content: { paddingHorizontal: spacing.md, gap: spacing.sm },
  payee: { fontSize: 17, fontWeight: '600', marginTop: 4 },
  body: { fontSize: 14 },
  done: { gap: spacing.md },
  small: { fontSize: 12 },
});
