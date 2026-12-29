import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RouteProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { inflowApi } from '../api/endpoints';
import { Button } from '../components/Button';
import { Card, EmptyState, SectionHeading } from '../components/Card';
import { ReviewItems } from '../components/inflow/ReviewItems';
import { useAnsweredRefunds } from '../components/inflow/useAnsweredRefunds';
import { toUserMessage } from '../lib/apiError';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { reviewItems, shownItems } from '../lib/refundQuestions';
import type { MoreStackParamList } from '../navigation/types';
import type { ChoiceScope } from '../types';
import { spacing, useTheme } from '../theme';
import { GlassScreen } from '../components/GlassScreen';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';

/** First and last day of the current calendar month, as YYYY-MM-DD. */
function monthBounds(today = new Date()): { start: string; end: string } {
  const y = today.getFullYear(), m = today.getMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  return { start: `${y}-${pad(m + 1)}-01`, end: `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}` };
}

/** "Money not counted yet" (Plan 2): the credits Fynora left out of income, one row per sender,
 *  each resolvable for every payment from that sender. Mirrors frontend/src/pages/MoneyReview.tsx. */
export function MoneyReviewScreen({ route }: { route: RouteProp<MoreStackParamList, 'MoneyReview'> }) {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { start, end } = route.params ?? monthBounds();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ transactionId: string; scope: ChoiceScope; label: string } | null>(null);
  const sendersQ = useQuery({ queryKey: ['unresolved-inflows', start, end], queryFn: () => inflowApi.unresolved(start, end) });
  const kindsQ = useQuery({ queryKey: ['inflow-kinds'], queryFn: () => inflowApi.kinds() });

  const { answered, onAnswered, forget } = useAnsweredRefunds(refresh);
  const { shown } = shownItems(reviewItems(sendersQ.data ?? []), answered);

  async function refresh() {
    invalidateFinancialData(queryClient);
    return (await sendersQ.refetch()).data ?? [];
  }

  async function apply(transactionId: string, kindId: string, scope: ChoiceScope, label: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await inflowApi.setChoice(transactionId, kindId, scope);
      hapticSuccess();
      setUndo({ transactionId, scope, label });
      forget(transactionId);
      void refresh();
      return true;
    } catch (e) {
      hapticError();
      setError(toUserMessage(e, "We couldn't save this choice. Please try again."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function undoLast() {
    if (!undo) return;
    try {
      await inflowApi.clearChoice(undo.transactionId, undo.scope);
      hapticSuccess();
      setUndo(null);
      void refresh();
    } catch (e) {
      hapticError();
      setError(toUserMessage(e, "We couldn't undo that choice. Please try again."));
    }
  }

  return (
    <GlassScreen style={styles.glassRoot}>
    <TabScrollView
      contentContainerStyle={padForTabBar([styles.content, { paddingTop: insets.top + spacing.md, paddingBottom: spacing.lg }], tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
      <SectionHeading title="Money not counted yet" />
      <Text style={[styles.small, { color: c.muted }]}>
        {start} – {end}. Tell Fynora what each payment was. You can apply your answer to every payment from that sender.
      </Text>
      {undo ? (
        <Card style={styles.undo}>
          <Text style={[styles.body, { color: c.ink }]}>Saved for {undo.label}.</Text>
          <Button label="Undo" variant="link" onPress={undoLast} />
        </Card>
      ) : null}
      {error ? <Text style={[styles.small, { color: c.dangerInk }]}>{error}</Text> : null}
      {sendersQ.isError ? <EmptyState message={toUserMessage(sendersQ.error, "We couldn't load this list. Please try again.")} /> : null}
      {sendersQ.data && shown.length === 0 ? <EmptyState message="No payments waiting for review" /> : null}
      {sendersQ.data ? (
        <ReviewItems
          items={shown}
          kinds={kindsQ.data}
          busy={busy}
          onApply={apply}
          onAnswered={onAnswered}
          onCreateKind={async (name, countsAsIncome) => {
            const created = await inflowApi.createKind(name, countsAsIncome);
            queryClient.setQueryData(['inflow-kinds'], [...(kindsQ.data ?? []), created]);
            return created;
          }}
        />
      ) : null}
    </TabScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  content: { paddingHorizontal: spacing.md, gap: spacing.sm },
  body: { fontSize: 14 },
  small: { fontSize: 12 },
  undo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
