import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { transactionsApi } from '../../api/endpoints';
import { LoadFailed } from '../../components/LoadFailed';
import { FaceBody, SheetButton } from '../../components/sheet/SheetParts';
import { SkeletonGroup, SkeletonListRow } from '../../components/skeletons/Skeletons';
import { TextInput } from '../../components/TextInput';
import { formatDate } from '../../lib/calendar';
import { rowTitle } from '../../lib/ledgerRows';
import { isGone } from '../../lib/paymentGone';
import { exactPaise } from '../../lib/rupees';
import { canJoin, likelyMatches, matchFilters } from '../../lib/transferMatch';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { radius, spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';
import { Part } from './Parts';
import { PayeeMark } from './PaymentRow';
import type { PaymentTools } from './paymentTools';

const NOT_JOINED = "We couldn't mark these as a transfer. Please try again.";

/** Finds the other side of a move between the user's own accounts, and joins the two once it is confirmed. */
export function TransferFace({ tools: { payment: t, busy, run, changed, done }, accountNames }: { tools: PaymentTools; accountNames: Map<string, string> }) {
  const c = useTheme();
  const [chosen, setChosen] = useState<Transaction | null>(null);
  const [typed, setTyped] = useState('');
  const keyword = useDebouncedValue(typed.trim(), 300);
  const searching = typed.trim().length > 0;
  const type = t.type === 'INCOME' ? 'EXPENSE' : 'INCOME';
  // Both under the payments' key, so that joining or changing one is seen here.
  const likely = useQuery({ queryKey: ['transactions', 'transfer-match', t.id, t.amount, t.date, t.type], queryFn: () => transactionsApi.search(matchFilters(t)) });
  const search = useQuery({
    queryKey: ['transactions', 'transfer-search', type, keyword], enabled: keyword.length > 0,
    queryFn: () => transactionsApi.search({ keyword, type, size: 25, sortField: 'date', sortDir: 'desc' }),
  });

  const nameOf = (row: Transaction) => accountNames.get(row.accountId) ?? 'an account';
  const small = [typography.bodyS, { color: c.mutedInk }];

  if (chosen) {
    const [from, to] = t.type === 'EXPENSE' ? [t, chosen] : [chosen, t];
    return (
      <FaceBody>
        <Side label={`From ${nameOf(from)}`} row={from} />
        <Ionicons name="arrow-down" size={22} color={c.mutedInk} style={styles.arrow} />
        <Side label={`To ${nameOf(to)}`} row={to} />
        <Text style={small}>Money moved between your own accounts is not counted as spent or received.</Text>
        <SheetButton
          main icon="checkmark" label="Yes, join them" disabled={busy}
          onPress={() => void run(async () => {
            // "Not found" can be the other one here, so it does not say that this payment is gone.
            changed(await transactionsApi.markTransfer(t.id, chosen.id).catch((e) => { throw isGone(e) ? new Error('not found') : e; }));
            done();
          }, NOT_JOINED, 'mark-transfer:pick')}
        />
        <SheetButton icon="search" label="Choose another" disabled={busy} onPress={() => setChosen(null)} />
      </FaceBody>
    );
  }

  const asked = searching ? search : likely;
  const waiting = searching && keyword !== typed.trim();
  const rows = asked.data && (searching ? asked.data.content.filter((row) => canJoin(t, row)) : likelyMatches(t, asked.data.content));
  return (
    <FaceBody>
      <Text style={[typography.bodyM, { color: c.ink }]}>{`Find the ${t.type === 'INCOME' ? 'expense' : 'income'} on the other account this money moved to or from.`}</Text>
      <TextInput
        value={typed} onChangeText={setTyped} placeholder="Search description, merchant, or bank…" placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false}
        accessibilityLabel="Search transactions to pair with" style={[typography.bodyM, styles.search, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]}
      />
      {rows && !waiting ? (
        <>
          <Text accessibilityRole="header" style={[typography.labelM, { color: c.ink }]}>
            {searching ? (rows.length > 0 ? 'Found' : 'No matching transactions found.')
              : rows.length === 0 ? 'No payment on your other accounts matches this one.'
              : rows.length === 1 ? 'This looks like it' : 'One of these looks like it'}
          </Text>
          {rows.map((row) => (
            <Pressable
              key={row.id} testID={`transfer-candidate-${row.id}`} onPress={() => setChosen(row)} accessibilityRole="button"
              accessibilityLabel={`${rowTitle(row)}, ${exactPaise(Math.abs(row.amount))}, ${nameOf(row)}, ${formatDate(row.date, { day: 'numeric', month: 'long', year: 'numeric' })}`}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Part><Row row={row} under={`${nameOf(row)}, ${formatDate(row.date)}`} /></Part>
            </Pressable>
          ))}
        </>
      ) : asked.isError && !asked.isFetching ? <LoadFailed message="We couldn't search your transactions." tone="danger" onRetry={() => void asked.refetch()} />
        : <SkeletonGroup>{[0, 1].map((i) => <SkeletonListRow key={i} />)}</SkeletonGroup>}
    </FaceBody>
  );
}

function Side({ label, row }: { label: string; row: Transaction }) {
  return <Part title={label}><Row row={row} under={formatDate(row.date)} /></Part>;
}

function Row({ row, under }: { row: Transaction; under: string }) {
  const c = useTheme();
  const received = row.type === 'INCOME';
  return (
    <View style={styles.row}>
      <PayeeMark transaction={row} size={36} />
      <View style={styles.words}>
        <Text style={[typography.labelM, { color: c.ink }]}>{rowTitle(row)}</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{under}</Text>
      </View>
      <Text style={[typography.numberS, { color: received ? c.successInk : c.dangerInk }]}>{`${received ? '+' : '-'}${exactPaise(Math.abs(row.amount))}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  search: { minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.ms },
  arrow: { alignSelf: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.ms },
  words: { flex: 1, minWidth: 140 },
  pressed: { opacity: 0.6 },
});
