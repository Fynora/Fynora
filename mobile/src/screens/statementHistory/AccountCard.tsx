import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BankLogo } from '../../components/BankLogo';
import { Card } from '../../components/Card';
import { spokenStatementTitle } from '../../lib/statementName';
import { money, rowLabel, rowName, transactionCount } from '../../lib/statementRows';
import { datesLine, firstEntries, rowAmount, rowSpoken, type Entry, type GapEntry, type StatementDates, type StatementEntry } from '../../lib/statementScreen';
import { spanText, type Row } from '../../lib/statementTimeline';
import { todayLocal } from '../../lib/dueDate';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { useStacked } from '../../components/sheet/SheetParts';
import { YearStrip } from './YearStrip';

/** The pressed row, for returning to it. Empty once the row is gone. */
export type RowRef = React.RefObject<React.ComponentRef<typeof View> | null>;
const DAY_MS = 86_400_000;

/** Mirrors the backend's 7 days (StatementImportService.DELETED_ACCOUNT_RETENTION); the backend is what removes it. */
function leavesIn(deletedAt: string | null): string {
  if (!deletedAt) return 'Deleted';
  const days = Math.max(0, Math.ceil((new Date(deletedAt).getTime() + 7 * DAY_MS - Date.now()) / DAY_MS));
  return days === 0 ? 'Deleted. Leaves this screen today' : `Deleted. Leaves this screen in ${days} day${days === 1 ? '' : 's'}`;
}

/** One account: what the year covers, then its statements and the days none covers. */
export function AccountCard({ row, entries, searching = false, year, dates, onOpen }: {
  row: Row;
  /** What to list, newest first. */
  entries: Entry[];
  /** Every match shows, without the strip. */
  searching?: boolean;
  /** The year shown, or null when every year is. */
  year: number | null;
  dates: StatementDates;
  onOpen: (entry: Entry, from: RowRef) => void;
}) {
  const c = useTheme();
  const { group } = row;
  // Kept for the year it was pressed in, so another year starts short again.
  const [allFor, setAllFor] = useState<number | null>(null);
  const { shown, hidden } = firstEntries(entries, searching || year === null || allFor === year);
  const title = group.statements[0]?.displayTitle?.trim();
  // The name is right above, so only the number is new when the title starts with it.
  const under = title?.startsWith(`${group.accountName} `) ? title.slice(group.accountName.length + 1).trim() : title;

  return (
    <Card testID={`account-${group.accountId}`} style={styles.card}>
      <View style={styles.head}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><BankLogo bank={group.bank} size={36} /></View>
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>{group.accountName}</Text>
          {under && under !== group.accountName ? (
            <Text accessibilityLabel={spokenStatementTitle(under)} style={[typography.bodyS, { color: c.mutedInk }]}>{under}</Text>
          ) : null}
          {group.deleted ? <Text style={[typography.bodyS, { color: c.warningInk }]}>{leavesIn(group.deletedAt)}</Text> : null}
          {group.primarySource === 'ACCOUNT_AGGREGATOR' ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Bank Sync active</Text> : null}
        </View>
      </View>
      {searching || year === null ? null : <YearStrip row={row} year={year} today={todayLocal()} />}
      <View>
        {shown.map((entry) => (entry.kind === 'gap'
          ? <GapRow key={`gap ${entry.gap.start}`} entry={entry} withYear={year === null} onOpen={onOpen} />
          : <StatementRow key={entry.statement.id} entry={entry} dates={dates} onOpen={onOpen} />))}
        {hidden > 0 ? (
          <Pressable
            onPress={() => setAllFor(year)} accessibilityRole="button" accessibilityLabel={`Show ${hidden} more from ${group.accountName}`}
            style={[styles.more, { borderTopColor: withAlpha(c.ink, 0.1) }]}
          >
            <Text style={[typography.labelM, { color: c.ink }]}>Show {hidden} more</Text>
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

function StatementRow({ entry, dates, onOpen }: { entry: StatementEntry; dates: StatementDates; onOpen: (entry: Entry, from: RowRef) => void }) {
  const c = useTheme();
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const bigText = useStacked();
  const s = entry.statement;
  const when = datesLine(s, dates);
  const label = rowLabel(s);
  const end = rowAmount(s);
  const ink = s.supersededBy ? c.mutedInk : c.ink;
  const amount = end ? (
    <View testID="statement-amount" style={bigText ? styles.amountBelow : styles.amount}>
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>{end.label}</Text>
      <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: ink }]}>{money(end.amount)}</Text>
    </View>
  ) : null;
  return (
    <Pressable
      ref={ref} testID={`statement-${s.id}`} onPress={() => onOpen(entry, ref)}
      accessibilityRole="button" accessibilityLabel={rowSpoken(s, dates)}
      style={({ pressed }) => [styles.row, { borderTopColor: withAlpha(c.ink, 0.1) }, pressed && styles.pressed]}
    >
      <View style={styles.grow}>
        <Text style={[typography.labelM, { color: ink }]}>{rowName(s)}</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{when ? `${when}, ` : ''}{transactionCount(s.transactionsImported)}</Text>
        {label ? <Text style={[typography.bodyS, { color: label.includes('duplicate') ? c.warningInk : c.mutedInk }]}>{label}</Text> : null}
        {bigText ? amount : null}
      </View>
      {bigText ? null : amount}
      <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
    </Pressable>
  );
}

function GapRow({ entry, withYear, onOpen }: { entry: GapEntry; withYear: boolean; onOpen: (entry: Entry, from: RowRef) => void }) {
  const c = useTheme();
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const days = spanText(entry.gap.start, entry.gap.end, withYear);
  return (
    <Pressable
      ref={ref} testID="gap-row" onPress={() => onOpen(entry, ref)}
      accessibilityRole="button" accessibilityLabel={`No statement, ${days}`}
      style={({ pressed }) => [styles.row, { borderTopColor: withAlpha(c.ink, 0.1) }, pressed && styles.pressed]}
    >
      <View style={styles.grow}>
        <Text style={[typography.labelM, { color: c.warningInk }]}>No statement</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{days}</Text>
      </View>
      <View style={[styles.gapIcon, { backgroundColor: c.warningBg }]}>
        <Ionicons name="alert-circle-outline" size={16} color={c.warningInk} />
      </View>
      <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { paddingBottom: spacing.xs, gap: spacing.ms },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms },
  grow: { flex: 1 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 60, paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pressed: { opacity: 0.6 },
  // A long name wraps; the amount never does.
  amount: { alignItems: 'flex-end', flexShrink: 0 },
  amountBelow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: spacing.xs, marginTop: 2 },
  gapIcon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  more: { minHeight: 48, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth },
});
