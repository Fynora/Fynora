import { Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { transactionsApi } from '../../api/endpoints';
import { LoadFailed } from '../../components/LoadFailed';
import { FaceBody, SheetButton } from '../../components/sheet/SheetParts';
import { SkeletonGroup, SkeletonLines } from '../../components/skeletons/Skeletons';
import { formatDate } from '../../lib/calendar';
import { exactPaise } from '../../lib/rupees';
import { typography, useTheme } from '../../theme';
import { Part } from './Parts';
import type { PaymentTools } from './paymentTools';

const FULL_DAY = { day: 'numeric', month: 'long', year: 'numeric' } as const;
const HAPPENED: Record<string, string> = {
  ACCOUNT_AGGREGATOR_TRANSACTION_CORRECTED: 'Bank reported a different value',
  ACCOUNT_AGGREGATOR_TRANSACTION_MISSING: 'No longer reported by the bank',
  ACCOUNT_AGGREGATOR_CORRECTION_ACKNOWLEDGED: 'You acknowledged this',
};

/** What the bank has said of this payment since it came. */
export function BankCorrectionFace({ tools: { payment: t, busy, run, changed, done } }: { tools: PaymentTools }) {
  const c = useTheme();
  const { data, isFetching, refetch } = useQuery({ queryKey: ['correction-history', t.id], queryFn: () => transactionsApi.correctionHistory(t.id) });
  const small = [typography.bodyS, { color: c.mutedInk }];
  return (
    <FaceBody>
      <Text style={[typography.bodyM, { color: c.ink }]}>{`It is ${exactPaise(Math.abs(t.amount))} in Fynora.`}</Text>
      {data ? data.map(({ action, createdAt, metadata: m }, i) => (
        <Part key={i}>
          <Text style={[typography.labelM, { color: c.ink }]}>{HAPPENED[action] ?? 'Changed'}</Text>
          {m.previousAmount === undefined ? null : (
            <Text style={[typography.bodyM, { color: c.ink }]}>{`${exactPaise(Number(m.previousAmount))} before, ${exactPaise(Number(m.newAmount))} now`}</Text>
          )}
          {m.amount === undefined ? null : (
            <Text style={[typography.bodyM, { color: c.ink }]}>{`${exactPaise(Number(m.amount))}${m.txnDate ? ` on ${formatDate(String(m.txnDate), FULL_DAY)}` : ''}`}</Text>
          )}
          <Text style={small}>{new Date(createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</Text>
        </Part>
      )) : isFetching ? <SkeletonGroup><SkeletonLines /></SkeletonGroup> : <LoadFailed message="We couldn't load this correction's history." onRetry={() => void refetch()} />}
      <View>
        <SheetButton
          main icon="checkmark" label="Acknowledge" disabled={busy}
          onPress={() => void run(
            async () => { changed(await transactionsApi.acknowledgeBankCorrection(t.id)); done(); },
            "We couldn't mark this correction as seen. Please try again.", 'bank-correction:acknowledge',
          )}
        />
      </View>
    </FaceBody>
  );
}
