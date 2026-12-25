import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { inflowApi } from '../../api/endpoints';
import { Button } from '../Button';
import { Card } from '../Card';
import { ReviewItems } from './ReviewItems';
import { useAnsweredRefunds } from './useAnsweredRefunds';
import { toUserMessage } from '../../lib/apiError';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { reviewItems, shownItems } from '../../lib/refundQuestions';
import type { ChoiceScope, InflowKind } from '../../types';
import { spacing, typography, useTheme } from '../../theme';

const SHOWN = 3;

/**
 * The import Done step's question: the payments this import added that Fynora does not count as
 * income yet, asked while the user still remembers them. Up to three questions, biggest first; "See
 * all" opens Money Review for the same days. Renders nothing when there is nothing to ask or the
 * list cannot be read -- the import itself succeeded either way. Mirrors
 * frontend/src/components/inflow/ImportMoneyInCard.tsx.
 */
export function ImportMoneyInCard({ statementImportIds, onSeeAll }: {
  statementImportIds: string[];
  onSeeAll: (start: string, end: string) => void;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ transactionId: string; scope: ChoiceScope; label: string } | null>(null);
  const [skipped, setSkipped] = useState(false);
  // One query per import, each caching the response as the server sent it; merged below.
  const importQs = useQueries({
    queries: statementImportIds.map((id) => ({
      queryKey: ['unresolved-inflows-import', id],
      queryFn: () => inflowApi.unresolvedForImport(id),
    })),
  });
  const kindsQ = useQuery({ queryKey: ['inflow-kinds'], queryFn: () => inflowApi.kinds(), enabled: statementImportIds.length > 0 });

  const { answered, onAnswered, forget } = useAnsweredRefunds(refresh);

  async function refresh() {
    invalidateFinancialData(queryClient);
    return (await Promise.all(importQs.map((q) => q.refetch()))).flatMap((r) => r.data ?? []);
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

  // Gate on `!data`, not `isError`: a refresh that fails after an answer (refresh() above) leaves the
  // list it already had, and hiding it then would also hide the Undo for that answer.
  const kindsFailed = kindsQ.isError && !kindsQ.data;
  if (skipped || importQs.length === 0 || importQs.some((q) => !q.data)) return null;
  const senders = importQs.flatMap((q) => q.data ?? []).sort((a, b) => b.total - a.total);
  if (senders.length === 0 && !undo && answered.length === 0) return null;

  const { shown, more } = shownItems(reviewItems(senders), answered, SHOWN);
  const payments = senders.reduce((n, s) => n + s.count, 0);
  const dates = senders.flatMap((s) => s.rows.map((r) => r.date)).sort();

  return (
    <View style={styles.wrap} testID="import-money-in-card">
      {payments > 0 ? (
        <View style={styles.head}>
          <Text style={[typography.labelM, { color: c.ink }]}>
            {payments === 1
              ? "1 payment you received isn't counted as income"
              : `${payments} payments you received aren't counted as income`}
          </Text>
          <Text style={[typography.caption, { color: c.mutedInk }]}>What were these payments? Your answer decides whether they count as income.</Text>
        </View>
      ) : null}
      {undo ? (
        <Card style={styles.undo}>
          <Text style={[typography.bodyS, { color: c.ink }]}>Saved for {undo.label}.</Text>
          <Button label="Undo" variant="link" onPress={undoLast} />
        </Card>
      ) : null}
      {error ? <Text style={[typography.caption, { color: c.dangerInk }]}>{error}</Text> : null}
      {/* Without the choices a row opens to nothing; point at the screen that can retry instead. */}
      {kindsFailed ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>We couldn&apos;t load the choices. See all on the Money not counted page.</Text>
      ) : null}
      {!kindsFailed ? (
        <ReviewItems
          items={shown}
          kinds={kindsQ.data}
          busy={busy}
          onApply={apply}
          onAnswered={onAnswered}
          onCreateKind={async (name, countsAsIncome) => {
            const created = await inflowApi.createKind(name, countsAsIncome);
            queryClient.setQueryData<InflowKind[]>(['inflow-kinds'], [...(kindsQ.data ?? []), created]);
            return created;
          }}
        />
      ) : null}
      {payments > 0 ? (
        <View style={styles.links}>
          {(more || kindsFailed) && dates.length > 0 ? (
            <Pressable accessibilityRole="link" hitSlop={8} onPress={() => onSeeAll(dates[0], dates[dates.length - 1])}>
              <Text style={[typography.labelS, { color: c.primary }]}>See all</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setSkipped(true)}>
            <Text style={[typography.labelS, { color: c.mutedInk }]}>Skip for now</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  head: { gap: 2 },
  undo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  links: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md, flexWrap: 'wrap' },
});
