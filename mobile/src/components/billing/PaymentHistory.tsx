import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { billingApi, type BillingHistoryEntry, type MySubscription } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { money, paymentStatus } from '../../lib/billingStatus';
import { fmtDate } from '../../lib/format';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { isPausedCold } from '../../lib/refreshingIndicator';
import { spacing, typography, useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';

/** Payments made on the website, newest first. The phone counterpart of the web's PaymentHistory. One
 *  "Invoice" action rather than the web's View and Download: the share sheet already offers both. */
export function PaymentHistory({ subscription, expected }: {
  subscription: MySubscription;
  /** They pay Fynora directly, so having no payments, or failing to load them, is worth saying. Someone
   *  who may never have paid sees nothing instead. */
  expected: boolean;
}) {
  const c = useTheme();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const historyQ = useQuery({ queryKey: ['billing-history'], queryFn: () => billingApi.history() });
  const payments = historyQ.data;
  // isFetched, not isError: a retry clears the error, and the message must not vanish meanwhile.
  // React Query keeps the last list when a refetch fails, so isError alone is not "nothing to show".
  // A first load waiting for a connection is neither an error nor "no payments" (isPausedCold).
  const failed = !payments && (historyQ.isFetched || isPausedCold(historyQ));

  async function openInvoice(entry: BillingHistoryEntry) {
    if (busyId) return;
    setBusyId(entry.id);
    setError(null);
    const startedAt = requestStartedAt();
    try {
      await billingApi.downloadInvoice(entry.id, `Fynora-invoice-${entry.id.slice(0, 8).toUpperCase()}.pdf`);
    } catch (e) {
      reportTransportFailure(e, 'billing-history:open-invoice', startedAt);
      setError(toUserMessage(e, 'We couldn’t open this invoice. Please try again.'));
    } finally {
      setBusyId(null);
    }
  }

  // Nothing to say while loading: an "empty" message here would flash before every real list.
  if (!payments && !failed) return null;
  if (!expected && !payments?.length) return null;

  return (
    <View>
      <Text accessibilityRole="header" style={[typography.cardTitle, styles.heading, { color: c.ink }]}>Payment history</Text>
      <Card style={styles.card}>
        {historyQ.isError && payments ? (
          <Text style={[typography.bodyS, styles.note, { color: c.muted }]}>We couldn’t refresh your payments. These are the ones we last loaded.</Text>
        ) : null}
        {!payments ? (
          <View style={styles.failed}>
            <Text style={[typography.bodyM, { color: c.muted }]}>We couldn’t load your payments.</Text>
            <Button label="Try again" variant="secondary" loading={historyQ.isFetching} onPress={() => void historyQ.refetch()} />
          </View>
        ) : payments.length === 0 ? (
          <Text style={[typography.bodyM, styles.note, { color: c.muted }]}>Payments show here once Razorpay confirms them.</Text>
        ) : payments.map((p, i) => {
          const day = fmtDate(p.createdAt) ?? '';
          const status = paymentStatus(p, subscription, payments);
          // Only a charge that happened has an amount and an invoice. The server stores 0 for a failed
          // or retried renewal, and answers 409 for its invoice. A refunded payment was charged, and its
          // invoice stays the record of that sale.
          const charged = !status.bad;
          const amount = charged ? money(p.amount, p.currency) : '—';
          return (
            <View key={p.id} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
              <View accessible accessibilityLabel={`${day}, ${charged ? amount : 'not charged'}, ${status.text}`} style={styles.main}>
                <View style={styles.grow}>
                  <Text style={[typography.labelM, { color: c.ink }]}>{day}</Text>
                  <Text style={[typography.bodyS, { color: status.bad ? c.dangerInk : c.muted }]}>{status.text}</Text>
                </View>
                <Text style={[typography.numberS, { color: c.ink }]}>{amount}</Text>
              </View>
              <View style={styles.invoice}>
                {charged ? (
                  <Pressable
                    onPress={() => void openInvoice(p)} disabled={busyId !== null} accessibilityRole="button"
                    accessibilityLabel={`Invoice, ${day}`} accessibilityState={{ disabled: busyId !== null, busy: busyId === p.id }}
                    style={[styles.link, busyId !== null && styles.off]}
                  >
                    <Text style={[typography.labelM, styles.underlined, { color: c.ink }]}>{busyId === p.id ? 'Opening…' : 'Invoice'}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })}
        {error ? <Text accessibilityRole="alert" style={[typography.bodyS, styles.note, { color: c.dangerInk }]}>{error}</Text> : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: spacing.sm },
  card: { padding: 0 },
  note: { padding: spacing.md },
  failed: { padding: spacing.md, gap: spacing.ms, alignItems: 'flex-start' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md, minHeight: 60, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  main: { flexGrow: 1, flexShrink: 1, flexBasis: 180, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md },
  grow: { flexGrow: 1, flexShrink: 1 },
  // As wide without an invoice, so the amounts line up.
  invoice: { minWidth: 62, alignItems: 'flex-end' },
  link: { minHeight: 44, justifyContent: 'center' },
  underlined: { textDecorationLine: 'underline' },
  off: { opacity: 0.5 },
});
