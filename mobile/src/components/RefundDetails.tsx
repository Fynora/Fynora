import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { inflowApi, transactionsApi } from '../api/endpoints';
import { toUserMessage } from '../lib/apiError';
import { fromLocalDateString } from '../lib/format';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { softenCapitals } from '../lib/ledgerRows';
import { dayBeside } from '../lib/refundQuestions';
import { exactRupees } from '../lib/shareAmount';
import type { RefundPurchase, RefundView, Transaction } from '../types';
import { radius, spacing, typography, useTheme } from '../theme';
import { Button } from './Button';
import { WhatWasIt, type Answer } from './inflow/WhatWasIt';

/**
 * What a payment's details say about a refund: on a purchase, its refunds and what it cost in the end;
 * on a refund, the purchase it was for and "Not this purchase"; after that, that it is not linked.
 * Mirrors frontend/src/components/RefundDetails.tsx.
 */
export function RefundDetails({ transactionId, date, refund, disabled = false, onOpenPurchase, onChanged, onMoreChoices }: {
  transactionId: string;
  /** The date of the payment these details are of. */
  date: string;
  refund: RefundView;
  /** Something else is happening to this payment (a delete). */
  disabled?: boolean;
  /** Rejects when the purchase could not be read. */
  onOpenPurchase: (purchase: RefundPurchase) => Promise<unknown>;
  /** Something was saved, with the payment as it is now when its link changed. Resolves once `refund`
   *  has been read again. */
  onChanged: (transaction?: Transaction) => Promise<unknown>;
  /** "More choices": the full "Counts as" picker is a part of its own. */
  onMoreChoices: () => void;
}) {
  const c = useTheme();
  // The purchase undone here, for Undo. Gone when the sheet closes: by then the user may have said
  // what the payment was, and "Counts as" shows and changes that.
  const [undone, setUndone] = useState<RefundPurchase | null>(null);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // a second tap lands before the disabled button is drawn

  async function run(action: () => Promise<unknown>, failed: string) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      hapticError();
      setError(toUserMessage(e, failed));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const askWhat = undone !== null && asking && !!refund.unlinkedByYou && !refund.lowersSpending;
  // Without them the question still offers "More choices" and "Not sure".
  const kindsQ = useQuery({ queryKey: ['inflow-kinds'], queryFn: () => inflowApi.kinds(), enabled: askWhat });

  const purchase = undone ? null : refund.purchase;
  const purchaseLine = purchase ? `Refund for ${softenCapitals(purchase.label)}, ${dayBeside(purchase.date, date)}` : null;
  const line = purchaseLine ?? answer?.message ?? 'Not linked to a purchase';

  // The button that was pressed is gone, so what replaced it is said aloud.
  const said = askWhat && !answer ? `${line}. What was it?` : line;
  const seen = useRef({ undone, answer });
  useEffect(() => {
    const before = seen.current;
    seen.current = { undone, answer };
    if (before.undone !== undone || before.answer !== answer) AccessibilityInfo.announceForAccessibility(said);
  }, [undone, answer, said]);

  const box = [styles.box, { borderColor: c.border }];
  const refunds = refund.refunds ?? [];
  if (refunds.length > 0) {
    return (
      <View style={box}>
        {refunds.map((r) => (
          <Text key={r.id} style={[typography.bodyS, { color: c.mutedInk }]}>
            {`Refunded on ${dayBeside(r.date, date)}: −${exactRupees(r.amount)}`}
          </Text>
        ))}
        {refund.youPaid != null ? (
          <Text style={[typography.labelM, { color: c.ink }]}>
            {`${refund.splitBill ? 'After refund' : 'You paid'}: ${exactRupees(refund.youPaid)}`}
          </Text>
        ) : null}
      </View>
    );
  }

  const off = saving || disabled;
  const problem = error ? <Text accessibilityRole="alert" style={[typography.caption, { color: c.dangerInk }]}>{error}</Text> : null;
  if (purchase && purchaseLine) {
    return (
      <View style={box}>
        <Pressable accessibilityRole="button" accessibilityLabel={purchaseLine} accessibilityHint="Opens that purchase"
          accessibilityState={{ disabled: off }} disabled={off} style={styles.open}
          onPress={() => void run(() => onOpenPurchase(purchase), "We couldn't open that purchase. Please try again.")}>
          <Text style={[typography.labelM, styles.openText, { color: c.ink }]}>{purchaseLine}</Text>
        </Pressable>
        {refund.reason ? <Text style={[typography.caption, { color: c.mutedInk }]}>{refund.reason}</Text> : null}
        <View style={styles.start}>
          <Button label="Not this purchase" variant="secondary" disabled={off}
            onPress={() => void run(async () => {
              const now = await transactionsApi.unlinkRefund(transactionId);
              hapticSuccess();
              await onChanged(now);
              setUndone(purchase);
              setAsking(true);
            }, "We couldn't undo that link. Please try again.")} />
        </View>
        {problem}
      </View>
    );
  }
  if (!undone && !refund.unlinkedByYou) return null;

  const undo = () => run(async () => {
    if (answer) {
      await answer.undo();
      hapticSuccess();
      await onChanged();
      setAnswer(null);
      setAsking(true);
    } else if (undone) {
      const now = await transactionsApi.linkRefund(transactionId, undone.id);
      hapticSuccess();
      await onChanged(now);
      setUndone(null);
      setAsking(false);
    }
  }, "We couldn't undo that choice. Please try again.");
  return (
    <View style={box}>
      <View style={styles.row}>
        <Text style={[typography.bodyS, styles.rowText, { color: c.ink }]}>{line}</Text>
        {undone ? <Button label="Undo" variant="secondary" loading={saving} disabled={off} onPress={() => void undo()} /> : null}
      </View>
      {!answer && refund.lowersSpending ? (
        <Text style={[typography.caption, { color: c.mutedInk }]}>
          {`It still lowers your ${fromLocalDateString(date).toLocaleDateString('en-IN', { month: 'long' })} spending.`}
        </Text>
      ) : null}
      {askWhat && !answer ? (
        <WhatWasIt transactionId={transactionId} kinds={kindsQ.data ?? []}
          onDone={(next) => { void onChanged(); setAnswer(next); }}
          onNotSure={() => setAsking(false)}
          onMoreChoices={() => { setAsking(false); onMoreChoices(); }} />
      ) : null}
      {problem}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, marginBottom: spacing.md, gap: spacing.sm },
  open: { minHeight: 44, justifyContent: 'center' },
  openText: { textDecorationLine: 'underline' },
  start: { flexDirection: 'row' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  rowText: { flex: 1 },
});
