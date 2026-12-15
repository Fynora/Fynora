import { useState, type Ref } from 'react';
import { Pressable, StyleSheet, Text, View, type TextInstance } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { statementRefreshApi, transactionsApi } from '../../api/endpoints';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { rowTitle } from '../../lib/ledgerRows';
import { dayMonth } from '../../lib/personSummary';
import { useLeaving } from '../../lib/useLeaving';
import { spacing, typography, useTheme } from '../../theme';
import type { DetectedDuplicate, NeedsYouAction, NeedsYouKind } from '../../types';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { GlassSurface } from '../GlassSurface';
import { REFRESH_OVERVIEW_KEY, StatementRefreshBanner } from '../StatementRefreshBanner';
import { rupees } from './rupees';
import { Leaving, Row, RowWords, TextLink } from './Section';
import { useDashboardLinks } from './useDashboardLinks';

type Destination = 'accounts' | 'budgets' | 'categoryReview' | 'importStatement';
interface Line { title: string; detail?: string; action: string; to?: Destination }

const over = (amount: number | null) => (amount !== null && Math.round(amount) > 0 ? `${rupees(amount)} over its limit` : null);

/** What each kind says, and where its action leads. Duplicates have no page: they open in place. */
const ROWS: Record<NeedsYouKind, (a: NeedsYouAction) => Line> = {
  CARD_BILL: (a) => {
    const owed = a.amount === null ? null : `${rupees(a.amount)} owed`;
    const due = a.date ? dayMonth(a.date) : '';
    return {
      title: a.count === 1 ? `${a.name ?? 'Card'} bill due ${due}` : `${a.count} card bills due, first on ${due}`,
      detail: (a.count === 1 ? [owed] : [a.name, owed]).filter(Boolean).join(', '),
      action: a.count === 1 ? 'Open card' : 'Open cards', to: 'accounts',
    };
  },
  LOW_BALANCE: (a) => ({
    title: a.count === 1 ? `${a.name ?? 'An account'} is running low` : `${a.count} accounts are running low`,
    detail: a.amount === null ? undefined
      : a.count === 1 ? `${rupees(a.amount)} left` : `Lowest: ${a.name}, ${rupees(a.amount)}`,
    action: a.count === 1 ? 'Open account' : 'Open accounts', to: 'accounts',
  }),
  BUDGET_REACHED: (a) => ({
    title: a.count === 1 ? `${a.name ?? 'A'} budget reached` : `${a.count} budgets reached`,
    detail: (a.count === 1 ? [over(a.amount)] : [a.name, over(a.amount)]).filter(Boolean).join(', '),
    action: a.count === 1 ? 'View budget' : 'View budgets', to: 'budgets',
  }),
  PAYMENTS_TO_SORT: (a) => ({
    title: a.count === 1 ? '1 payment needs a category' : `${a.count} payments need a category`,
    action: a.count === 1 ? 'Sort it' : 'Sort them', to: 'categoryReview',
  }),
  DUPLICATES: (a) => ({
    title: a.count === 1 ? '1 possible duplicate' : `${a.count} possible duplicates`,
    detail: 'Left out of your totals', action: 'Review',
  }),
  STATEMENT: (a) => {
    const stops = a.name && a.date ? dayMonth(a.date) : null;
    return {
      title: !stops ? 'A statement is missing'
        : a.count === 1 ? `${a.name} statements stop on ${stops}` : `${a.count} accounts need a newer statement`,
      detail: stops && a.count > 1 ? `${a.name} stops on ${stops}` : undefined,
      action: 'Import', to: 'importStatement',
    };
  },
};

/** What is waiting, and how many rows that is. `rows` is null when the server did not say. */
export function useNeedsYou(actions: NeedsYouAction[] | undefined): { rows: NeedsYouAction[] | null; count: number } {
  const { data: refresh } = useQuery({ queryKey: REFRESH_OVERVIEW_KEY, queryFn: statementRefreshApi.overview, retry: false });
  const refreshOffered = !!refresh?.enabled && refresh.updatable.length + refresh.needsPassword.length > 0;
  // A kind this version has no words for is left out rather than shown blank.
  const rows = actions?.filter((a) => a.kind in ROWS) ?? null;
  // The offer to read old statements again belongs with the statement row, so the two count once.
  const ownRow = refreshOffered && !rows?.some((a) => a.kind === 'STATEMENT');
  return { rows, count: (rows?.length ?? 0) + (ownRow ? 1 : 0) };
}

/** "4 need you" at the top of the page. */
export function NeedsYouButton({ count, onPress }: { count: number; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.button}>
      <GlassSurface style={styles.pill}>
        <Text style={[typography.labelM, { color: count > 0 ? c.warningInk : c.ink }]}>
          {count === 0 ? 'All clear' : count === 1 ? '1 needs you' : `${count} need you`}
        </Text>
      </GlassSurface>
    </Pressable>
  );
}

/** Everything waiting on the customer, in the server's order, all of it. */
export function NeedsYou({ rows, count, duplicates, duplicateCount, titleRef }: {
  rows: NeedsYouAction[] | null; count: number; duplicates: DetectedDuplicate[]; duplicateCount: number; titleRef?: Ref<TextInstance>;
}) {
  const c = useTheme();
  const go = useDashboardLinks();
  const shown = useLeaving(rows ?? [], (a) => a.kind);
  if (rows === null && count === 0) return null;
  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title="Needs you" titleRef={titleRef} />
      {shown.map(({ item: a, leaving }, i) => {
        const line = ROWS[a.kind](a);
        return (
          <Leaving key={a.kind} testID={`needs-you-${a.kind}`} leaving={leaving}>
            {a.kind === 'DUPLICATES' ? <DuplicatesRow first={i === 0} line={line} duplicates={duplicates} total={duplicateCount} /> : (
              <Row first={i === 0}><RowWords title={line.title} detail={line.detail} /><TextLink label={line.action} onPress={go[line.to!]} /></Row>
            )}
          </Leaving>
        );
      })}
      {/* Always here, below the statement row that comes last, so its pop-ups outlive the row. */}
      <StatementRefreshBanner plain />
      {count === 0 && shown.length === 0 ? (
        <Text style={[typography.bodyM, styles.none, { color: c.mutedInk }]}>Nothing needs you right now.</Text>
      ) : null}
    </DashboardCard>
  );
}

function DuplicatesRow({ first, line, duplicates, total }: { first: boolean; line: Line; duplicates: DetectedDuplicate[]; total: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Row first={first}>
        <RowWords title={line.title} detail={line.detail} />
        <TextLink label={open ? 'Close' : line.action} expanded={open} onPress={() => setOpen((o) => !o)} />
      </Row>
      {open ? <Duplicates items={duplicates} total={total} /> : null}
    </>
  );
}

function Duplicates({ items, total }: { items: DetectedDuplicate[]; total: number }) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState<string | null>(null);
  const [counted, setCounted] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  async function notADuplicate(id: string) {
    setSaving(id);
    setFailed(false);
    try {
      await transactionsApi.confirmNotDuplicate(id);
      // The row stays until the new figures arrive, so it must not ask again meanwhile.
      setCounted((ids) => [...ids, id]);
      hapticSuccess();
      invalidateFinancialData(queryClient);
    } catch {
      hapticError();
      setFailed(true);
    } finally {
      setSaving(null);
    }
  }

  return (
    <View style={styles.duplicates}>
      {failed ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>
          {"We couldn't update this transaction. Please try again."}
        </Text>
      ) : null}
      {items.map((d) => {
        const name = rowTitle({ description: '', merchant: d.merchant });
        const done = counted.includes(d.transactionId);
        const answer = done ? 'Counted' : 'Not a duplicate';
        return (
          <Row key={d.transactionId} first>
            <RowWords title={name} detail={`${dayMonth(d.date)}, ${rupees(d.amount)}`} oneLine />
            <TextLink label={saving === d.transactionId ? 'Saving…' : answer} disabled={done || saving !== null}
              spokenLabel={`${answer}: ${name}, ${rupees(d.amount)}`} onPress={() => void notADuplicate(d.transactionId)} />
          </Row>
        );
      })}
      {total > items.length ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>and {total - items.length} more</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md },
  button: { minHeight: 44 },
  pill: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 22 },
  none: { paddingTop: spacing.ms },
  duplicates: { paddingBottom: spacing.sm },
});
