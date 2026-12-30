import { useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueries, useQuery } from '@tanstack/react-query';
import { statementImportsApi } from '../../api/endpoints';
import { LoadFailed } from '../../components/LoadFailed';
import { MerchantLogo } from '../../components/MerchantLogo';
import { SkeletonGroup, SkeletonTransactionRow } from '../../components/skeletons/Skeletons';
import { fmtDate } from '../../lib/format';
import { rowTitle } from '../../lib/ledgerRows';
import { importAgainBlocked, money, moneyInOut, onlyMonthAdded, returningWith, rowName, transactionCount } from '../../lib/statementRows';
import { sameFile, type StatementDates, type StatementEntry } from '../../lib/statementScreen';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import type { Transaction } from '../../types';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { Line, SheetButton, TextLink, useStacked } from '../../components/sheet/SheetParts';
import type { StatementActions } from './useStatementActions';

const FIRST = 5;
const ORDER = ['first', 'second', 'third', 'fourth', 'fifth'];
const inWords = (list: string[]) => `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** A statement's own transactions, asked again on every opening: a delete is described by how many there are. */
const transactionsQuery = (id: string, live: boolean) => ({
  queryKey: ['statement-import-transactions', id], queryFn: () => statementImportsApi.transactions(id), staleTime: 0, enabled: live,
});

function Note({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <View style={[styles.note, { backgroundColor: withAlpha(c.ink, 0.06) }]}>{children}</View>;
}

/** One statement: what to know about it, its balances, its two files, and the transactions it holds now. */
export function StatementFace({ entry: { statement: s, group }, dates, actions, live, onChoose }: {
  entry: StatementEntry; dates: StatementDates; actions: StatementActions;
  /** False while the sheet slides away, when the statement may already be deleted. */
  live: boolean; onChoose: (id: string) => void;
}) {
  const c = useTheme();
  const [showAll, setShowAll] = useState(false);
  const all = group.statements;
  const copies = sameFile(s, all);
  const returning = returningWith(s, all);
  const own = useQuery(transactionsQuery(s.id, live));
  const held = useQueries({ queries: copies.map((x) => transactionsQuery(x.id, live)) }).map((q) => q.data?.length ?? null);
  const back = useQueries({ queries: returning.map((x) => transactionsQuery(x.id, live)) }).map((q) => q.data?.length ?? null);
  const comingBack = back.length > 0 && back.every((n) => n !== null) ? back.reduce<number>((sum, n) => sum + (n ?? 0), 0) : null;

  const newer = all.find((x) => x.id === s.supersededBy);
  const earlier = all.filter((x) => x.supersededBy === s.id);
  const blocked = importAgainBlocked(s, group);
  const onlyMonth = onlyMonthAdded(s, copies);
  // The rest comes in by importing the file again, so nothing is offered where that is off.
  const addRest = blocked === null ? actions.wholeFileAllowed : null;
  const isDue = s.totalAmountDue != null || s.paymentDueDate != null;
  const busy = actions.busyId !== null;
  const making = actions.downloading?.statementId === s.id ? actions.downloading.kind : null;
  const locked = actions.summaryIncluded === false;

  const transactions = own.data;
  const newest = [...transactions ?? []].sort((a, b) => b.date.localeCompare(a.date));
  const sums = moneyInOut(newest);
  /** Beside the button that failed: Delete can be a long list away from the files. */
  const problem = (of: 'delete' | 'file') => {
    const message = actions.errorFor(s.id, of);
    return message ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{message}</Text> : null;
  };
  const small = [typography.bodyS, { color: c.mutedInk }];
  const words = [typography.bodyS, { color: c.ink }];

  const top = (
    <View style={styles.part}>
      {s.supersededBy ? (
        <Note>
          <Text style={words}><Text style={typography.labelM}>Replaced.</Text> A newer statement took its place, so these transactions aren&apos;t counted.</Text>
          {newer ? <TextLink label="Open the newer one" onPress={() => onChoose(newer.id)} /> : null}
        </Note>
      ) : null}
      {earlier.length > 0 ? (
        <Note>
          <Text style={words}>This replaced {earlier.length === 1 ? 'an earlier copy' : `${earlier.length} earlier copies`}.</Text>
          {earlier.map((x) => <TextLink key={x.id} label={earlier.length === 1 ? 'See the earlier copy' : `See ${rowName(x)}`} onPress={() => onChoose(x.id)} />)}
        </Note>
      ) : null}
      {copies.length > 0 && held.every((n) => n !== null) ? (
        <Note>
          <Text style={words}>
            <Text style={typography.labelM}>You imported this file {copies.length === 2 ? 'twice' : `${copies.length} times`}.</Text>{' '}
            {copies.length === 2
              ? `The first holds ${transactionCount(held[0]!)} now, the second ${held[1]}.`
              : `They hold ${inWords(held.map(String))} transactions now.`} Deleting one removes only its own.
          </Text>
          {copies.map((x, i) => (x.id === s.id ? null
            : <TextLink key={x.id} label={`Open the ${ORDER[i] ?? `one from ${fmtDate(x.importedAt)}`}`} onPress={() => onChoose(x.id)} />))}
        </Note>
      ) : null}
      {onlyMonth ? (
        <Note>
          <Text style={words}>Only {onlyMonth} was added from this file.{addRest === true ? ' Import it again to add the rest.' : addRest === false ? ' Plus can add the rest.' : ''}</Text>
          {addRest === false ? <TextLink label="See Plus" onPress={actions.showPlans} /> : null}
        </Note>
      ) : null}
      {dates.get(s.id)?.approximate ? <Note><Text style={words}>This file prints no dates. They come from its first and last transaction.</Text></Note> : null}

      {isDue ? (
        <View>
          {s.totalAmountDue != null ? <Line label="Total due" value={money(s.totalAmountDue)} /> : null}
          {s.paymentDueDate ? <Line label="Due date" value={fmtDate(s.paymentDueDate) ?? s.paymentDueDate} /> : null}
        </View>
      ) : s.openingBalance !== null || s.closingBalance !== null ? (
        <View>
          {s.openingBalance !== null ? <Line label="Opening balance" value={money(s.openingBalance)} /> : null}
          {s.closingBalance !== null ? <Line strong label="Closing balance" value={money(s.closingBalance)} /> : null}
        </View>
      ) : null}

      <SheetButton
        main icon="share-outline" label={making === 'original' ? 'Opening the file…' : 'Save or share original'} busy={making === 'original'}
        disabled={busy || actions.downloading !== null} onPress={() => void actions.original(s)}
      />
      <SheetButton
        icon={locked ? 'lock-closed-outline' : 'document-text-outline'} label={making === 'summary' ? 'Making the summary…' : 'Fynora summary'}
        busy={making === 'summary'} disabled={busy || actions.downloading !== null} onPress={() => void actions.summary(s)}
        tag={locked ? 'Plus' : undefined} spoken={locked ? 'Fynora summary, part of Plus' : undefined}
      />
      {problem('file')}

      {transactions ? (
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[typography.labelM, { color: c.ink }]}>
            {transactions.length === 0 ? 'No transactions from this statement now' : `${transactionCount(transactions.length)} from this statement`}
          </Text>
          {transactions.length > 0 ? (
            <Text style={small}>
              <Text style={{ color: c.dangerInk }}>{money(sums.out)}</Text> out, <Text style={{ color: c.successInk }}>{money(sums.in)}</Text> in
            </Text>
          ) : null}
          {s.transactionsSkipped > 0 ? <Text style={small}>{transactionCount(s.transactionsSkipped)} left out when you imported it.</Text> : null}
          {s.duplicateCount > 0 ? (
            <Text style={[typography.bodyS, { color: c.warningInk }]}>
              {s.duplicateCount === 1 ? '1 looks like a transaction' : `${s.duplicateCount} look like transactions`} you already have.
            </Text>
          ) : null}
        </View>
      ) : own.isError || own.fetchStatus === 'paused' ? (
        <LoadFailed message="We couldn't load these transactions." onRetry={() => void own.refetch()} />
      ) : (
        <SkeletonGroup testID="transactions-loading">{[0, 1, 2].map((i) => <SkeletonTransactionRow key={i} />)}</SkeletonGroup>
      )}
    </View>
  );

  const quiet = (label: string, icon: React.ComponentProps<typeof Ionicons>['name'], onPress: () => void, off: boolean, color: string, why?: string) => (
    <Pressable
      onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={why} accessibilityState={{ disabled: off }}
      style={({ pressed }) => [styles.quiet, (pressed || off) && styles.off]}
    >
      <Ionicons name={icon} size={18} color={color} />
      <Text style={[typography.labelM, styles.shrink, { color }]}>{label}</Text>
    </Pressable>
  );
  const bottom = (
    <View>
      {newest.length > FIRST ? <TextLink label={showAll ? 'Show fewer' : `Show all ${newest.length}`} onPress={() => setShowAll(!showAll)} /> : null}
      <Text style={[small, styles.imported]}>Imported {fmtDate(s.importedAt)}. Uploaded as {s.fileName}</Text>
      <View style={[styles.last, { borderTopColor: withAlpha(c.ink, 0.1) }]}>
        {quiet('Import this file again', 'refresh-outline', () => actions.startAgain(s), busy || blocked !== null, c.ink, blocked ?? undefined)}
        {blocked ? <Text style={[small, styles.why]}>{blocked}</Text> : null}
        {/* Above Delete: under it, it could be out of sight. */}
        {problem('delete')}
        {quiet('Delete statement', 'trash-outline', () => actions.askDelete(s, group, transactions?.length ?? null, comingBack), busy, c.dangerInk)}
      </View>
    </View>
  );

  return (
    // A list, not a scroll of everything: "Show all" can be several hundred.
    <FlatList
      data={showAll ? newest : newest.slice(0, FIRST)} keyExtractor={(t) => t.id} renderItem={({ item }) => <TransactionRow t={item} />}
      ListHeaderComponent={top} ListFooterComponent={bottom} style={styles.list} contentContainerStyle={styles.listBody}
    />
  );
}

function TransactionRow({ t }: { t: Transaction }) {
  const c = useTheme();
  const stacked = useStacked();
  const income = t.type === 'INCOME';
  const about = [fmtDate(t.date), t.categoryName, t.reconciliationStatus === 'DUPLICATE' && 'Duplicate, not counted'].filter(Boolean).join(', ');
  const amount = (
    <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: income ? c.successInk : c.dangerInk }]}>
      {income ? '+' : '-'}{money(t.amount)}
    </Text>
  );
  return (
    <View accessible style={[styles.row, { borderTopColor: withAlpha(c.ink, 0.1) }]}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <MerchantLogo merchant={t.merchant || rowTitle(t)} domain={t.logoDomain} size={36} />
      </View>
      <View testID="transaction-words" style={styles.grow}>
        <Text numberOfLines={stacked ? undefined : 2} style={[typography.bodyM, { color: c.ink }]}>{rowTitle(t)}</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{about}</Text>
        {stacked ? amount : null}
      </View>
      {stacked ? null : amount}
    </View>
  );
}

const styles = StyleSheet.create({
  // Out to the sheet's edge, so the scroll bar is not drawn over the amounts.
  list: { flexGrow: 0, flexShrink: 1, marginHorizontal: -spacing.md },
  listBody: { paddingHorizontal: spacing.md },
  part: { gap: spacing.ms },
  note: { borderRadius: radius.lg, paddingHorizontal: spacing.ms, paddingVertical: spacing.sm },
  heading: { gap: 2, marginTop: spacing.sm, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  imported: { marginTop: spacing.ms },
  last: { marginTop: spacing.ms, borderTopWidth: StyleSheet.hairlineWidth },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 48 },
  off: { opacity: 0.45 },
  why: { paddingLeft: 30, paddingBottom: spacing.sm },
});
