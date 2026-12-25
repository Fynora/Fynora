import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useQuery } from '@tanstack/react-query';
import { inflowApi, type PeopleSuggestion } from '../../api/endpoints';
import { monthLabelLong, toLocalDateString } from '../../lib/format';
import { cardPhrase, rowLabel, type FindingRow, type LookAtRow } from '../../lib/insightsFeed';
import { rupees } from '../../lib/insightsPage';
import { dayMonth } from '../../lib/personSummary';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList, LedgerDrillThroughFilters } from '../../navigation/types';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { RowsLoading, SectionFailed, TextLink } from '../moneyFlow/Section';
import { useAskForMoney } from '../people/AskForMoney';
import { BillPickerSheet } from '../people/BillPickerSheet';
import { SplitBillSheet } from '../people/SplitBillSheet';
import { RecurringQuestion } from '../RecurringQuestion';
import { OutlineButton } from './OutlineButton';
import { cardLines, PaymentLines } from './PaymentLines';
import { PeopleLookAtRow } from './PeopleLookAtRow';
import { useWorthALook, type VisitMemory } from './useWorthALook';
import type { TrackInsights } from './useInsightsEvents';

/** How many rows show before "Show all". Rows kept for later come after and are always shown. */
export const FIRST_ROWS = 5;
/** How many Ask Fyn shows before it sends the person to Insights for the rest. */
const BRIEF_ROWS = 3;

const DONE_WORDS = { 'equal-payments': 'Both are right', 'bank-charge': 'Got it', 'price-change': 'Got it' } as const;

/** "See payments", or the charge or charges a bank took. */
function seeWords(row: FindingRow): string {
  if (row.finding !== 'bank-charge') return 'See payments';
  return row.payments.length === 1 ? 'See charge' : 'See charges';
}

type Tabs = BottomTabNavigationProp<AppTabParamList>;
function openTransactions(navigation: Tabs, filters: Omit<LedgerDrillThroughFilters, 'nonce'>) {
  trackNavigation('transactions', 'contextual');
  navigation.navigate('Transactions', { filters: { ...filters, nonce: Date.now() } });
}

function Title({ children }: { children: string }) {
  const c = useTheme();
  return <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>{children}</Text>;
}
function Detail({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={[typography.bodyM, styles.detail, { color: c.mutedInk }]}>{children}</Text>;
}

function Finding({ row, buttons, track }: { row: FindingRow; buttons: (done: string) => ReactNode; track: TrackInsights }) {
  const c = useTheme();
  const [shown, setShown] = useState(false);
  const words = shown ? 'Hide' : seeWords(row);
  return (
    <>
      <Title>{row.title}</Title>
      <Detail>{`${row.detail}${row.accountName ? ` ${row.accountName}.` : ''}`}</Detail>
      {shown ? (
        <View style={[styles.proof, { backgroundColor: withAlpha(c.ink, 0.06) }]}><PaymentLines payments={row.payments} tones={cardLines(c)} /></View>
      ) : null}
      <View style={styles.actions}>
        {buttons(DONE_WORDS[row.finding])}
        {row.payments.length > 0 ? (
          <TextLink
            label={words} spokenLabel={`${words}: ${rowLabel(row)}`} expanded={shown}
            onPress={() => { if (!shown) track('INSIGHTS_PAYMENTS_OPENED'); setShown(!shown); }}
          />
        ) : null}
      </View>
    </>
  );
}

/**
 * "Worth a look": findings to check and questions to answer, in the server's order. The section is not drawn
 * with nothing to say.
 */
export function WorthALook({ month, track, visit, onImport, brief }: {
  /** The picked month (YYYY-MM), or null for the newest. */
  month: string | null;
  track: TrackInsights;
  /** What was marked done on this visit, kept by the screen while the month changes. */
  visit: VisitMemory;
  onImport: () => void;
  /** Ask Fyn's opening screen: the first few rows under a heading that counts them all, and a link to Insights
   *  for the rest. `covered` says how far the statements reach. */
  brief?: { covered: string | null };
}) {
  const c = useTheme();
  const navigation = useNavigation<Tabs>();
  const { status, rows, error, retry, done, undo, answered, later, reopen } = useWorthALook(month, track, visit);
  const [all, setAll] = useState(false);
  const first = brief ? BRIEF_ROWS : FIRST_ROWS;
  /** Rows kept for later here. In Ask Fyn those kept earlier stay in Insights. */
  const [keptHere, setKeptHere] = useState<Set<string>>(new Set());

  // The built-in Paid back kind, which "Always do this for <person>" remembers the sender with.
  const kindsQ = useQuery({ queryKey: ['inflow-kinds'], queryFn: () => inflowApi.kinds(), retry: false });
  const paidBackKindId = (kindsQ.data ?? []).find((k) => k.builtIn === 'PAID_BACK')?.id ?? null;
  const [picking, setPicking] = useState<PeopleSuggestion | null>(null);
  // People Part 7c: a bill a repeated split could not split, opened to split by hand.
  const [splitting, setSplitting] = useState<PeopleSuggestion | null>(null);
  const { ask, prompt } = useAskForMoney();
  const today = toLocalDateString(new Date());

  // By date alone: the person's name is the server's label, not words the payment's text is known to have.
  function openDay(item: PeopleSuggestion) {
    if (item.date) openTransactions(navigation, { dateFrom: item.date, dateTo: item.date, label: `${item.label} · ${dayMonth(item.date)}` });
  }

  // The button that was pressed goes away, so a screen reader is told what took its place.
  function markDone(row: LookAtRow) { done(row); AccessibilityInfo.announceForAccessibility(`Done: ${rowLabel(row)}`); }
  function keepForLater(row: LookAtRow) {
    setKeptHere((now) => new Set(now).add(row.key));
    later(row);
    AccessibilityInfo.announceForAccessibility(`Saved for later: ${rowLabel(row)}`);
  }

  const doneButton = (row: LookAtRow, words: string) => (
    <OutlineButton label={words} spokenLabel={`${words}: ${rowLabel(row)}`} onPress={() => markDone(row)} />
  );
  const laterButton = (row: LookAtRow) => (
    <TextLink label="Check later" spokenLabel={`Check later: ${rowLabel(row)}`} onPress={() => keepForLater(row)} />
  );

  function body(row: LookAtRow): ReactNode {
    switch (row.kind) {
      case 'finding':
        return <Finding row={row} track={track} buttons={(words) => <>{doneButton(row, words)}{laterButton(row)}</>} />;
      case 'card-statement':
        return (
          <>
            <Title>{`A card statement is missing for ${monthLabelLong(row.month)}.`}</Title>
            <Detail>{`You paid ${rupees(row.total)} toward ${cardPhrase(row)}. Upload its statement to see what you spent it on.`}</Detail>
            <View style={styles.actions}>
              <OutlineButton label="Upload statement" onPress={onImport} />
              {doneButton(row, 'Got it')}
              {laterButton(row)}
            </View>
          </>
        );
      case 'people':
        return (
          <>
            <PeopleLookAtRow
              item={row.item} today={today} paidBackKindId={paidBackKindId}
              onAck={() => answered(row)} onGotIt={() => markDone(row)} onPickBill={setPicking}
              onAsk={(s) => ask({ label: s.label, owed: s.owed ?? s.amount })}
              onOpenPayment={openDay} onSplit={setSplitting}
            />
            <View style={styles.underPerson}>{laterButton(row)}</View>
          </>
        );
      case 'new-recurring':
        return (
          <>
            <Title>{`New repeating payment: ${row.item.merchant}`}</Title>
            <RecurringQuestion merchant={row.item.merchant} state="NEEDS_ANSWER" answer={null} amount={row.item.averageAmount} label={row.item.label} />
            {laterButton(row)}
          </>
        );
      case 'amount-changed':
        return (
          <>
            <Title>{`Amount changed: ${row.merchant}`}</Title>
            <RecurringQuestion merchant={row.merchant} state="AMOUNT_CHANGED" answer={row.category || null} amount={row.latestAmount} />
            <View style={styles.actions}>
              {doneButton(row, 'Got it')}
              <TextLink
                label="See payments" spokenLabel={`See payments: ${rowLabel(row)}`}
                onPress={() => { track('INSIGHTS_PAYMENTS_OPENED'); openTransactions(navigation, { keyword: row.merchant, label: row.merchant }); }}
              />
              {laterButton(row)}
            </View>
          </>
        );
    }
  }

  const left = rows.filter((r) => r.state === 'open').length;
  const saved = rows.filter((r) => r.state === 'saved').length;
  if (!brief && status === 'ready' && rows.length === 0 && !prompt && !picking && !splitting) return null;

  // Only rows still to look at are held back; a done or saved line is short, and hiding it would lose its Undo.
  let open = 0;
  const visible = rows.filter((r) =>
    r.state === 'open' ? ++open <= first || all : r.state === 'done' || !brief || keptHere.has(r.row.key));
  const count = status !== 'ready' ? undefined : [left > 0 ? `${left} left` : saved > 0 ? '' : 'All done', saved > 0 ? `${saved} saved for later` : '']
    .filter(Boolean).join(', ');

  const content = (
    <>
      {status === 'loading' ? <RowsLoading label="Loading what is worth a look" count={3} />
        : status === 'error' ? <SectionFailed text="We couldn't load what is worth a look." onRetry={retry} />
          : visible.map(({ row, state }, i) => (
            <View key={row.key} testID="look-row" style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
              {state === 'open' ? body(row) : (
                <View style={styles.line}>
                  <Text style={[typography.bodyM, styles.words, { color: state === 'done' ? c.mutedInk : c.ink }]}>
                    {`${state === 'done' ? 'Done' : 'Saved for later'}: ${rowLabel(row)}`}
                  </Text>
                  {state === 'done'
                    ? <TextLink label="Undo" spokenLabel={`Undo: ${rowLabel(row)}`} onPress={() => undo(row)} />
                    : <TextLink label="Open" spokenLabel={`Open: ${rowLabel(row)}`} onPress={() => reopen(row)} />}
                </View>
              )}
            </View>
          ))}
      {brief && status === 'ready' && left > first ? (
        <TextLink label={`See all ${left} in Insights`} onPress={() => { trackNavigation('insights', 'contextual'); navigation.navigate('Insights'); }} />
      ) : null}
      {!brief && status === 'ready' && left > FIRST_ROWS && !all ? <TextLink label={`Show all ${left}`} onPress={() => setAll(true)} /> : null}
      {error ? <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.dangerInk }]}>{error}</Text> : null}
      {prompt}
      {picking && picking.txnId ? (
        <BillPickerSheet
          mode="bill"
          credit={{ txnId: picking.txnId, label: picking.label, amount: picking.amount, date: picking.date ?? today }}
          options={picking.bills}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {splitting && splitting.txnId ? (
        <SplitBillSheet
          transaction={{ id: splitting.txnId, amount: splitting.amount, date: splitting.date ?? today,
            description: splitting.label, merchant: splitting.label }}
          onClose={() => setSplitting(null)}
          // "Link it" works from the payment itself: that day's transactions. The sheet closes first.
          onLinkIt={() => { const item = splitting; setSplitting(null); openDay(item); }}
        />
      ) : null}
    </>
  );

  if (brief) {
    const nothing = status === 'ready' && visible.length === 0 && !error;
    return (
      <View testID="worth-a-look">
        <Text accessibilityRole="header" style={[typography.screenTitle, { color: c.ink }]}>
          {status !== 'ready' ? 'Things to check' : left > 0 ? `${left} ${left === 1 ? 'thing' : 'things'} to check` : 'All checked'}
        </Text>
        {brief.covered ? <Text style={[typography.bodyM, styles.detail, { color: c.mutedInk }]}>{brief.covered}</Text> : null}
        {nothing ? content : <DashboardCard style={styles.brief}>{content}</DashboardCard>}
      </View>
    );
  }
  return (
    <DashboardCard testID="worth-a-look">
      <DashboardSectionHeader title="Worth a look" caption={count} />
      {content}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: spacing.ms },
  brief: { marginTop: spacing.ms, paddingVertical: spacing.xs },
  detail: { marginTop: spacing.xs },
  proof: { marginTop: spacing.sm, borderRadius: radius.md, paddingHorizontal: spacing.ms, paddingVertical: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md, rowGap: spacing.xs, marginTop: spacing.sm },
  // In line with the answers above it, which start after the person's icon.
  underPerson: { paddingLeft: 28 + spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms },
  words: { flex: 1 },
});
