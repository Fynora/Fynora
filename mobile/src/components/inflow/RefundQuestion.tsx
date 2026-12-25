import { useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { transactionsApi } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { dayMonth } from '../../lib/personSummary';
import { dayBeside, type RefundRow } from '../../lib/refundQuestions';
import { exactRupees } from '../../lib/shareAmount';
import type { InflowKind, UnresolvedSender } from '../../types';
import { spacing, typography, useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { WhatWasIt, type Answer } from './WhatWasIt';

/**
 * "Is this a refund for your ₹421 payment on 27 Oct?" -- one payment, answered in one tap. The answer
 * stays here with its Undo; the screen keeps this until it is left. Mirrors
 * frontend/src/components/inflow/RefundQuestion.tsx.
 */
export function RefundQuestion({ row, sender, kinds, onChanged, onMoreChoices }: {
  row: RefundRow;
  sender: UnresolvedSender;
  kinds: InflowKind[];
  /** Something was saved: true for an answer, false when it was undone. */
  onChanged: (answered: boolean) => void;
  onMoreChoices: () => void;
}) {
  const c = useTheme();
  const [asking, setAsking] = useState<'refund' | 'what'>('refund');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // a second tap lands before the disabled button is drawn

  const purchase = row.refundSuggestion;
  const question = `Is this a refund for your ${exactRupees(purchase.amount)} payment on ${dayBeside(purchase.date, row.date)}?`;

  // The button that was pressed is gone, so what replaced it is said aloud.
  function finish(next: Answer | null) {
    setAnswer(next);
    setAsking('refund');
    AccessibilityInfo.announceForAccessibility(next?.message ?? question);
    onChanged(next !== null);
  }

  async function send(request: () => Promise<unknown>, next: Answer | null, failed: string) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await request();
      hapticSuccess();
      finish(next);
    } catch (e) {
      hapticError();
      setError(toUserMessage(e, failed));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Card testID="refund-question">
      {answer ? (
        <View style={styles.answer}>
          <Text style={[typography.bodyS, styles.answerText, { color: c.ink }]}>{answer.message}</Text>
          <Button label="Undo" variant="secondary" loading={saving}
            onPress={() => void send(answer.undo, null, "We couldn't undo that choice. Please try again.")} />
        </View>
      ) : (
        <View style={styles.wrap}>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>
            {`${sender.label} sent you ${exactRupees(row.amount)} on ${dayMonth(row.date)}.`}
          </Text>
          {asking === 'refund' ? (
            <>
              <Text style={[typography.labelM, { color: c.ink }]}>{question}</Text>
              <View style={styles.buttons}>
                <Button label="Yes, refund" loading={saving}
                  onPress={() => void send(() => transactionsApi.linkRefund(row.id, purchase.purchaseTransactionId), {
                    message: `Done. This now cost you ${exactRupees(purchase.costAfter)}.`,
                    undo: () => transactionsApi.unlinkRefund(row.id, true),
                  }, "We couldn't save this choice. Please try again.")} />
                <Button label="No" variant="secondary" disabled={saving} onPress={() => {
                  setError(null);
                  setAsking('what');
                  AccessibilityInfo.announceForAccessibility('What was it?');
                }} />
              </View>
            </>
          ) : (
            <WhatWasIt transactionId={row.id} kinds={kinds} onDone={finish} onMoreChoices={onMoreChoices} />
          )}
        </View>
      )}
      {error ? <Text accessibilityRole="alert" style={[typography.caption, styles.error, { color: c.dangerInk }]}>{error}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  answer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  answerText: { flex: 1 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  error: { marginTop: spacing.sm },
});
