import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PeopleItem, PeopleLine, WithPeople } from '../../api/endpoints';
import { fmtCurrency } from '../../lib/format';
import { shortDate } from '../../lib/reportSections/trend';
import { cashDirection, peopleLineLabel } from '../../lib/withPeople';
import { spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';
import { SectionHeading } from '../Card';

const total = (lines: PeopleLine[]) => lines.reduce((sum, l) => sum + l.amount, 0);

/**
 * "With people" (people spec Part 14): money with people in the month, in two groups that tie to the
 * figures, then let-go and cash. A line opens to the payments behind it; a payment opens in the
 * Transactions tab. Drawn only when the month has something with people.
 */
export function WithPeopleCard({ section, onOpen }: { section: WithPeople | null | undefined; onOpen: (item: PeopleItem) => void }) {
  const c = useTheme();
  if (!section) return null;
  const extras = [section.letGo, section.settledInCash].filter((l): l is PeopleLine => l != null);
  return (
    <DashboardCard testID="with-people">
      <SectionHeading title="With people" />
      <Group title="Not your spending" hint="Taken off this month's spending." lines={section.notSpending} onOpen={onOpen} />
      <Group title="Came back from people" hint="Not counted as income." lines={section.cameBack} onOpen={onOpen} />
      {section.friendBills ? <FriendBills line={section.friendBills} /> : null}
      {extras.length > 0 ? (
        <View style={[styles.extras, { borderTopColor: c.border }]}>
          {extras.map((l) => <Line key={l.kind} line={l} small onOpen={onOpen} />)}
        </View>
      ) : null}
    </DashboardCard>
  );
}

/** Part 16 PR 3: the user's part of bills friends paid, counted in this month's spending (the month it was
 *  covered) with no bank payment behind it -- so nothing to open. */
function FriendBills({ line }: { line: PeopleLine }) {
  const c = useTheme();
  const title = 'Your part of bills friends paid';
  const sum = fmtCurrency(line.amount);
  return (
    <View style={styles.group}>
      <View style={styles.groupHead} accessible accessibilityRole="header" accessibilityLabel={`${title}, ${sum}`}>
        <Text style={[typography.bodyM, styles.bold, styles.main, { color: c.ink }]}>{title}</Text>
        <Text style={[typography.bodyM, styles.bold, { color: c.ink }]}>{sum}</Text>
      </View>
      <Text style={[typography.caption, { color: c.mutedInk }]}>Counted as spending this month, though no bank payment was made this month.</Text>
      {line.items.map((i, n) => (
        <View key={`${i.date}-${n}`} style={[styles.row, { borderTopColor: c.border }]}>
          <View style={styles.main}>
            <Text style={[typography.bodyM, { color: c.ink }]} numberOfLines={1}>{i.label}</Text>
            <Text style={[typography.caption, { color: c.mutedInk }]} numberOfLines={1}>{shortDate(i.date)}</Text>
          </View>
          <Text style={[typography.bodyM, { color: c.ink }]}>{fmtCurrency(i.amount)}</Text>
        </View>
      ))}
    </View>
  );
}

function Group({ title, hint, lines, onOpen }: { title: string; hint: string; lines: PeopleLine[]; onOpen: (item: PeopleItem) => void }) {
  const c = useTheme();
  if (lines.length === 0) return null;
  const sum = fmtCurrency(total(lines));
  return (
    <View style={styles.group}>
      <View style={styles.groupHead} accessible accessibilityRole="header" accessibilityLabel={`${title}, ${sum}`}>
        <Text style={[typography.bodyM, styles.bold, { color: c.ink }]}>{title}</Text>
        <Text style={[typography.bodyM, styles.bold, { color: c.ink }]}>{sum}</Text>
      </View>
      <Text style={[typography.caption, { color: c.mutedInk }]}>{hint}</Text>
      {lines.map((l) => <Line key={l.kind} line={l} onOpen={onOpen} />)}
    </View>
  );
}

function Line({ line, small = false, onOpen }: { line: PeopleLine; small?: boolean; onOpen: (item: PeopleItem) => void }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const label = peopleLineLabel(line.kind);
  const text = small ? [typography.caption, { color: c.mutedInk }] : [typography.bodyM, { color: c.ink }];
  return (
    <View>
      <Pressable
        onPress={() => setOpen((o) => !o)} accessibilityRole="button"
        accessibilityLabel={`${label}, ${fmtCurrency(line.amount)}`}
        accessibilityHint={open ? 'Hides the payments' : 'Shows the payments'}
        accessibilityState={{ expanded: open }}
        style={[styles.row, { borderTopColor: c.border }]}
      >
        <Text style={[text, styles.main]} numberOfLines={2}>{open ? '▴' : '▾'} {label}</Text>
        <Text style={text}>{fmtCurrency(line.amount)}</Text>
      </Pressable>
      {open ? line.items.map((i, n) => <Item key={`${i.txnId ?? 'cash'}-${n}`} item={i} onOpen={onOpen} />) : null}
    </View>
  );
}

function Item({ item, onOpen }: { item: PeopleItem; onOpen: (item: PeopleItem) => void }) {
  const c = useTheme();
  const sub = item.txnId == null ? `${shortDate(item.date)} · ${cashDirection(item.fromUser)}` : shortDate(item.date);
  const body = (
    <>
      <View style={styles.main}>
        <Text style={[typography.bodyM, { color: c.ink }]} numberOfLines={1}>{item.label}</Text>
        <Text style={[typography.caption, { color: c.mutedInk }]} numberOfLines={1}>{sub}</Text>
      </View>
      <Text style={[typography.bodyM, { color: c.ink }]}>{fmtCurrency(item.amount)}</Text>
    </>
  );
  if (item.txnId == null) return <View style={[styles.item, styles.row]}>{body}</View>;
  return (
    <Pressable
      onPress={() => onOpen(item)} accessibilityRole="button"
      accessibilityLabel={`${item.label}, ${fmtCurrency(item.amount)} on ${shortDate(item.date)}`}
      accessibilityHint="Opens it in your transactions"
      style={[styles.item, styles.row]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: spacing.sm },
  groupHead: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  bold: { fontWeight: '600' },
  extras: { marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: 6 },
  item: { paddingLeft: spacing.lg },
  main: { flex: 1, minWidth: 0 },
});
