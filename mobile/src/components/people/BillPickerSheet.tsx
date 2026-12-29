import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  insightsApi, peopleApi, transactionsApi, type BillOption, type BillShare, type PeopleSuggestion, type PeopleSuggestions,
} from '../../api/endpoints';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { TextInput } from '../TextInput';
import { PeopleLookAtRow } from '../insights/PeopleLookAtRow';
import { toUserMessage } from '../../lib/apiError';
import { fmtCurrency, fromLocalDateString, toLocalDateString, withSep } from '../../lib/format';
import { hapticError, hapticSelectionIfChanged, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { rowTitle } from '../../lib/ledgerRows';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import { radius, spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';

/** The picker's window: two weeks before the payment, then two weeks after (spec §6 A). */
const WINDOW_DAYS = 14;

interface Payment {
  txnId: string;
  label: string;
  amount: number;
  date: string;
}

type Props =
  /** A credit: which bill is it a share of? `options` are the server's, best first; null: look them up. */
  | { mode: 'bill'; credit: Payment; options: BillOption[] | null; onClose: () => void }
  /** A bill ("Split this"): whose money was a share of it? */
  | { mode: 'credit'; bill: Payment & { category: string | null }; onClose: () => void };

interface Option {
  id: string;
  category: string | null;
  payee: string;
  date: string;
  amount: number;
  /** What is left of the bill after its shares; for a credit, its amount. */
  remaining: number;
}

function dayMonth(date: string): string {
  return withSep(fromLocalDateString(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
}

function addDays(date: string, days: number): string {
  const d = fromLocalDateString(date);
  d.setDate(d.getDate() + days);
  return toLocalDateString(d);
}

function fromTransaction(t: Transaction): Option {
  return { id: t.id, category: t.categoryName || null, payee: rowTitle(t), date: t.date, amount: Math.abs(t.amount), remaining: Math.abs(t.amount) };
}

/** Before the anchor date first, nearest first; then after it, nearest first. */
function nearestFirst(options: Option[], anchor: string): Option[] {
  const distance = (o: Option) => Math.abs(fromLocalDateString(o.date).getTime() - fromLocalDateString(anchor).getTime());
  return [...options].sort((a, b) => {
    const aAfter = a.date > anchor ? 1 : 0;
    const bAfter = b.date > anchor ? 1 : 0;
    return aAfter - bAfter || distance(a) - distance(b);
  });
}

/**
 * Links a credit to a bill as someone's share of it (spec §7; screens 2 and 3 of the approved share
 * mockup). The first bill is chosen for the user, who still confirms: the app never links on its
 * own the first time. "Something else" searches every expense, for a share that came back outside
 * the two weeks (a deposit returned months later). Once linked, "every month?" is asked in place
 * when the server now suggests it for this credit.
 */
export function BillPickerSheet(props: Props) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const anchor = props.mode === 'bill' ? props.credit : props.bill;
  const [searching, setSearching] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [searchFor, setSearchFor] = useState('');
  const [chosenId, setChosenId] = useState<string | null>(null);
  /** "Who paid a share?": the credits ticked, by id; null until the user changes them (the nearest one). */
  const [ticked, setTicked] = useState<string[] | null>(null);
  const [linking, setLinking] = useState(false);
  const inFlight = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** {@code billLeft}: what was left of the bill when linking; the figures refresh right after, this one too. */
  /** {@code replaced}: these credits' own earlier links to the bill, which the link replaced (Part 4). */
  const [linked, setLinked] = useState<{ shares: BillShare[]; option: Option; billLeft: number; replaced: number } | null>(null);
  const [everyMonth, setEveryMonth] = useState<PeopleSuggestion | null>(null);
  /** People spec Part 4: the share amount as typed, for the one payment it was typed against. */
  const [typed, setTyped] = useState<{ id: string; text: string } | null>(null);

  // The search waits for a pause in typing, so each letter is not a request.
  useEffect(() => {
    const timer = setTimeout(() => setSearchFor(keyword.trim()), 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  const given = props.mode === 'bill' ? props.options : null;
  const windowQ = useQuery({
    queryKey: ['people', 'pick', props.mode, anchor.txnId],
    queryFn: () => transactionsApi.search({
      type: props.mode === 'bill' ? 'EXPENSE' : 'INCOME',
      dateFrom: addDays(anchor.date, -WINDOW_DAYS),
      dateTo: addDays(anchor.date, WINDOW_DAYS),
      size: 50,
    }),
    enabled: !searching && given === null,
  });
  const searchQ = useQuery({
    queryKey: ['people', 'pick', 'search', searchFor],
    queryFn: () => transactionsApi.search({ type: 'EXPENSE', keyword: searchFor || undefined, size: 30, sortField: 'date', sortDir: 'desc' }),
    enabled: searching,
  });

  // What the search found, before asking the server which of it a link can still take.
  const found: Option[] = useMemo(() => {
    // A transfer, refund or reversal is not spending: the server refuses a share on it, so never offer one.
    const plain = (t: Transaction) => t.id !== anchor.txnId && t.reconciliationStatus === 'OK';
    if (searching) return (searchQ.data?.content ?? []).filter(plain).map(fromTransaction);
    if (given) return [];
    const rows = (windowQ.data?.content ?? [])
      .filter(plain)
      // A share comes from a person; a bill can be paid to anyone.
      .filter((t) => props.mode === 'bill' || t.counterpartyType === 'PERSON');
    return nearestFirst(rows.map(fromTransaction), anchor.date);
  }, [searching, searchQ.data, given, windowQ.data, anchor.txnId, anchor.date, props.mode]);
  const foundIds = found.map((o) => o.id);
  // "Who paid a share?" also asks what is left of the bill itself: the ticks add up to at most that.
  // "Share of which bill?" asks what is left of the credit: the share is at most that (Part 4).
  const askIds = [...foundIds, props.mode === 'credit' ? props.bill.txnId : props.credit.txnId];
  // A bill with a loan answer, or a bill or credit with nothing left, would be refused: leave it out,
  // and count what is left of the rest. An older server cannot say: the list stays as found.
  const linkableQ = useQuery({
    queryKey: ['people', 'linkable', askIds],
    queryFn: () => peopleApi.linkable(askIds),
    // The server's own bills need no checking, but the credit they would take from still does.
    enabled: foundIds.length > 0 || props.mode === 'bill',
    retry: false,
  });
  const options: Option[] = useMemo(() => {
    // The suggested bills are already ones the link can take; a search replaces them.
    if (given && !searching) {
      return given.map((b) => ({ id: b.billId, category: b.category, payee: b.payeeLabel, date: b.date, amount: b.amount, remaining: b.remaining }));
    }
    // Nothing until the server says what the link can take, so a refused one never flashes up.
    if (linkableQ.isPending && foundIds.length > 0) return [];
    if (!linkableQ.data) return found;
    const left = new Map(linkableQ.data.map((l) => [l.id, l.remaining]));
    return found.filter((o) => left.has(o.id)).map((o) => ({ ...o, remaining: left.get(o.id) as number }));
  }, [given, searching, found, foundIds.length, linkableQ.data, linkableQ.isPending]);

  const chosen = options.find((o) => o.id === chosenId) ?? options[0] ?? null;

  // People spec Part 11: several credits to one bill. What is left of the bill: the server's figure;
  // left out of its answer, a link would be refused, so nothing; an older server, the whole bill.
  const billLeft = props.mode === 'credit'
    ? (linkableQ.data ? (linkableQ.data.find((l) => l.id === props.bill.txnId)?.remaining ?? 0) : props.bill.amount)
    : 0;
  // A bill already all shared: the server leaves it out, and any link would be refused.
  const nothingLeft = props.mode === 'credit' && billLeft <= 0;
  const tickedIds = ticked ?? (options[0] && !nothingLeft ? [options[0].id] : []);
  // In the order shown, which is the order they are linked in; each takes what the bill has left.
  const tickedCredits = options.filter((o) => tickedIds.includes(o.id));
  const coveredAtMost = tickedCredits.reduce((sum, o) => sum + Math.min(o.remaining, Math.max(0, billLeft - sum)), 0);
  const billCovered = coveredAtMost >= billLeft;
  function toggle(id: string) {
    setTicked((prev) => {
      const now = prev ?? tickedIds;
      return now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    });
  }
  // People spec Part 4: one share being linked gets an amount, the most that fits until lowered.
  // Several ticked: each takes as much as fits (Sid 2026-12-03), so no field.
  const linkingOne = props.mode === 'bill' ? chosen : (tickedCredits.length === 1 ? tickedCredits[0] : null);
  // What is left of the credit: the server's figure; left out of its answer, nothing; an older server, all of it.
  const creditLeft = props.mode === 'bill'
    ? (linkableQ.data ? (linkableQ.data.find((l) => l.id === props.credit.txnId)?.remaining ?? 0) : props.credit.amount)
    : (linkingOne?.remaining ?? 0);
  // A pair already linked: the server replaces that link with this one, so the amount is the pair's
  // total, and what is left of either side counts that link back in (Part 4). A rule's share stays.
  const oneBillId = props.mode === 'credit' ? props.bill.txnId : (linkingOne?.id ?? null);
  const billSharesQ = useQuery({
    queryKey: ['people', 'bill-shares', oneBillId],
    queryFn: () => peopleApi.billShares(oneBillId as string),
    enabled: oneBillId !== null,
    retry: false,
  });
  const earlierOf = (creditId: string) => (billSharesQ.data ?? [])
    .filter((s) => s.creditId === creditId && !s.fromRule)
    .reduce((sum, s) => sum + s.amount, 0);
  const earlier = linkingOne ? earlierOf(props.mode === 'bill' ? props.credit.txnId : linkingOne.id) : 0;
  const most = linkingOne ? Math.max(0, Math.min(creditLeft, props.mode === 'bill' ? linkingOne.remaining : billLeft) + earlier) : 0;
  // Unread links: a typed amount could shrink a link the app cannot see, so no field; the link
  // takes as much as fits, as before Part 4.
  const amountShown = linkingOne !== null && most > 0 && billSharesQ.isSuccess;
  const amountField = typed && linkingOne && typed.id === linkingOne.id ? typed.text : amountText(most);
  const reading = readShareAmount(amountField, most);
  // Untouched, or typed back up to the most: no amount, so the server's own cap stands.
  const lowered = amountShown && reading.ok && Math.round(reading.amount * 100) < Math.round(most * 100) ? reading.amount : undefined;
  const canLinkOne = linkingOne !== null && most > 0 && !billSharesQ.isPending && (!amountShown || reading.ok);
  const fitsNote = earlier > 0
    ? `${exactRupees(earlier)} is linked already. This amount replaces it; up to ${exactRupees(most)} fits.`
    : `Up to ${exactRupees(most)} fits. Lower it if only part was a share.`;
  const loading = (searching ? searchQ.isLoading : given === null && windowQ.isLoading) || linkableQ.isLoading;

  async function linkTicked() {
    if (tickedCredits.length < 2 || props.mode !== 'credit' || inFlight.current) return;
    inFlight.current = true;
    setLinking(true);
    setFailed(null);
    try {
      // All or none: a refusal leaves every one of them unlinked, and the sheet open to change the ticks.
      const shares = await peopleApi.linkAll(props.bill.txnId, tickedCredits.map((o) => o.id));
      hapticSuccess();
      invalidateFinancialData(queryClient);
      // Several at once: no "every month?" here; Insights still asks it of each.
      setLinked({ shares, option: tickedCredits[0], billLeft, replaced: tickedCredits.reduce((sum, o) => sum + earlierOf(o.id), 0) });
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "We couldn't link them. Please try again."));
    } finally {
      inFlight.current = false;
      setLinking(false);
    }
  }

  async function linkChosen() {
    const one = linkingOne;
    if (!one || !canLinkOne || inFlight.current) return;
    inFlight.current = true;
    setLinking(true);
    setFailed(null);
    const creditId = props.mode === 'bill' ? props.credit.txnId : one.id;
    const billId = props.mode === 'bill' ? one.id : props.bill.txnId;
    try {
      const share = await peopleApi.link(creditId, billId, lowered);
      hapticSuccess();
      invalidateFinancialData(queryClient);
      setLinked({ shares: [share], option: one, billLeft, replaced: earlier });
      // Screen 3: the same sender in other months? The server says, once the link is in.
      const next = await queryClient.fetchQuery<PeopleSuggestions>({
        queryKey: ['people', 'suggestions'], queryFn: () => peopleApi.suggestions(), staleTime: 0,
      }).catch(() => null);
      setEveryMonth(next?.items.find((s) => s.kind === 'EVERY_MONTH' && s.txnId === creditId) ?? null);
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "We couldn't link it. Please try again."));
    } finally {
      inFlight.current = false;
      setLinking(false);
    }
  }

  function linkLabel(o: Option): string {
    // A lowered amount is named on the button, so it never reads as linking the whole credit.
    const part = (joiner: string) => (lowered !== undefined ? `${exactRupees(lowered)} ${joiner}` : '');
    return props.mode === 'bill'
      ? `Link ${part('')}to ${dayMonth(o.date)} ${o.category ?? o.payee}`
      : `Link ${part('of ')}${dayMonth(o.date)} ${fmtCurrency(o.amount)}`;
  }

  function doneText(): string {
    if (!linked) return '';
    const bill = props.mode === 'bill'
      ? { date: linked.option.date, name: linked.option.category ?? linked.option.payee, remaining: linked.option.remaining }
      : { date: props.bill.date, name: props.bill.category ?? props.bill.label, remaining: linked.billLeft };
    // What the server's own figure will be: what was left of the bill, plus the links these replaced,
    // less these shares.
    const yours = Math.max(0, bill.remaining + linked.replaced - linked.shares.reduce((sum, s) => sum + s.amount, 0));
    return `Your share of the ${dayMonth(bill.date)} ${bill.name} is now ${fmtCurrency(yours)}.`;
  }

  const title = props.mode === 'bill' ? 'Share of which bill?' : 'Who paid a share?';
  const subtitle = props.mode === 'bill'
    ? `${fmtCurrency(props.credit.amount)} from ${props.credit.label} · ${dayMonth(props.credit.date)}`
    : `${fmtCurrency(props.bill.amount)} to ${props.bill.label} · ${dayMonth(props.bill.date)}`;

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={linking ? () => {} : props.onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable
          style={styles.backdrop}
          onPress={linking ? undefined : props.onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          {linked ? (
            <View style={styles.done}>
              <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">Linked.</Text>
              <Text style={[typography.bodyM, { color: c.ink }]}>{doneText()}</Text>
              {everyMonth ? (
                <PeopleLookAtRow
                  item={everyMonth}
                  today={toLocalDateString(new Date())}
                  paidBackKindId={null}
                  onAck={() => {
                    // Insights asks the same question: once the server has the answer, it goes there too.
                    void insightsApi.acknowledge(everyMonth.kind, everyMonth.ackKey)
                      .then(() => {
                        void queryClient.invalidateQueries({ queryKey: ['insight-acknowledgements'] });
                        void queryClient.invalidateQueries({ queryKey: ['people', 'suggestions'] });
                      })
                      .catch(() => {});
                    props.onClose();
                  }}
                  onAnswered={props.onClose}
                  // Not offered on an every-month row; there only to satisfy the row's other kinds.
                  onPickBill={() => {}}
                  onAsk={() => {}}
                  onOpenPayment={() => {}}
                />
              ) : (
                <Button label="Done" onPress={props.onClose} />
              )}
            </View>
          ) : (
            <>
              <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{title}</Text>
              <Text style={[typography.bodyS, styles.subtitle, { color: c.mutedInk }]}>{subtitle}</Text>
              {searching ? (
                <TextInput
                  value={keyword}
                  onChangeText={setKeyword}
                  placeholder="Search your payments"
                  placeholderTextColor={c.mutedInk}
                  accessibilityLabel="Search your payments"
                  autoFocus
                  style={[styles.search, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]}
                />
              ) : null}
              <FlatList
                data={options}
                keyExtractor={(o) => o.id}
                style={styles.list}
                ListEmptyComponent={
                  <Text style={[typography.bodyM, styles.empty, { color: c.mutedInk }]}>
                    {loading ? 'Looking…' : props.mode === 'bill' ? 'No payments here.' : 'No money from people in these two weeks.'}
                  </Text>
                }
                renderItem={({ item: o }) => {
                  const label = `${o.category ?? 'No category'}, ${dayMonth(o.date)}, ${o.payee}, ${fmtCurrency(o.amount)}`;
                  if (props.mode === 'credit') {
                    const checked = tickedIds.includes(o.id);
                    // Once the ticks cover the bill, another would have nothing left to take.
                    const off = !checked && billCovered;
                    return (
                      <Pressable
                        onPress={() => { hapticSelectionIfChanged(null, o.id); toggle(o.id); }}
                        disabled={off || linking}
                        accessibilityRole="checkbox"
                        accessibilityLabel={label}
                        accessibilityState={{ checked, disabled: off || linking }}
                        style={[styles.option, { borderColor: checked ? c.primary : c.border, opacity: off ? 0.5 : 1 }]}
                      >
                        <View style={[styles.checkbox, { borderColor: checked ? c.primary : c.border, backgroundColor: checked ? c.primary : 'transparent' }]}>
                          {checked ? <Text style={[styles.tick, { color: c.onPrimary }]}>✓</Text> : null}
                        </View>
                        <View style={styles.optionText}>
                          <Text style={[typography.labelM, { color: c.ink }]}>{`${o.category ?? 'No category'} · ${dayMonth(o.date)}`}</Text>
                          <Text style={[typography.bodyS, { color: c.mutedInk }]} numberOfLines={1}>{o.payee}</Text>
                        </View>
                        <Text style={[typography.numberS, { color: c.successInk }]}>{`+${fmtCurrency(o.amount)}`}</Text>
                      </Pressable>
                    );
                  }
                  const selected = chosen?.id === o.id;
                  return (
                    <Pressable
                      onPress={() => { hapticSelectionIfChanged(chosen?.id ?? null, o.id); setChosenId(o.id); }}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected }}
                      style={[styles.option, { borderColor: selected ? c.primary : c.border }]}
                    >
                      <View style={styles.optionText}>
                        <Text style={[typography.labelM, { color: c.ink }]}>{`${o.category ?? 'No category'} · ${dayMonth(o.date)}`}</Text>
                        <Text style={[typography.bodyS, { color: c.mutedInk }]} numberOfLines={1}>{o.payee}</Text>
                      </View>
                      <Text style={[typography.numberS, { color: props.mode === 'bill' ? c.dangerInk : c.successInk }]}>
                        {`${props.mode === 'bill' ? '−' : '+'}${fmtCurrency(o.amount)}`}
                      </Text>
                    </Pressable>
                  );
                }}
              />
              {props.mode === 'bill' && !searching ? (
                <Text style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>
                  {'Bills in the 2 weeks around it, nearest first. "Something else" searches all your payments.'}
                </Text>
              ) : null}
              {props.mode === 'credit' && options.length > 0 ? (
                <Text style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>
                  {nothingLeft
                    ? 'Nothing is left of this bill to share.'
                    : `${fmtCurrency(linkingOne && reading.ok ? Math.max(0, reading.amount - earlier) : coveredAtMost)} of ${fmtCurrency(billLeft)} ticked`}
                </Text>
              ) : null}
              {amountShown && linkingOne ? (
                <View style={styles.amount}>
                  <Text style={[typography.bodyS, { color: c.mutedInk }]}>Share amount (₹)</Text>
                  <TextInput
                    value={amountField}
                    onChangeText={(text) => setTyped({ id: linkingOne.id, text })}
                    keyboardType="decimal-pad"
                    editable={!linking}
                    accessibilityLabel="Share amount (₹)"
                    accessibilityHint={reading.ok ? fitsNote : reading.message}
                    style={[styles.search, styles.amountInput, { backgroundColor: c.inputBg, borderColor: reading.ok ? c.border : c.dangerInk, color: c.ink }]}
                  />
                  <Text style={[typography.bodyS, { color: reading.ok ? c.mutedInk : c.dangerInk }]}>
                    {reading.ok ? fitsNote : reading.message}
                  </Text>
                </View>
              ) : null}
              {props.mode === 'bill' && linkingOne && most <= 0 && !linkableQ.isPending && !billSharesQ.isPending ? (
                <Text style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>Nothing is left of this money to share.</Text>
              ) : null}
              {failed ? (
                <Text accessibilityRole="alert" style={[typography.bodyS, styles.note, { color: c.dangerInk }]}>
                  {failed}
                </Text>
              ) : null}
              <View style={styles.actions}>
                {props.mode === 'bill' && chosen ? (
                  <Button label={linkLabel(chosen)} onPress={() => void linkChosen()} loading={linking} disabled={!canLinkOne} />
                ) : null}
                {props.mode === 'credit' && tickedCredits.length === 1 ? (
                  <Button label={linkLabel(tickedCredits[0])} onPress={() => void linkChosen()} loading={linking} disabled={!canLinkOne} />
                ) : null}
                {props.mode === 'credit' && tickedCredits.length > 1 ? (
                  <Button label={`Link ${tickedCredits.length} shares`} onPress={() => void linkTicked()} loading={linking} />
                ) : null}
                {props.mode === 'bill' && !searching ? (
                  <Button label="Something else" variant="link" onPress={() => setSearching(true)} disabled={linking} />
                ) : null}
                <Button label="Cancel" variant="link" onPress={props.onClose} disabled={linking} />
              </View>
            </>
          )}
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '85%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  subtitle: { marginTop: 2, marginBottom: spacing.sm },
  search: { minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, marginBottom: spacing.sm },
  // flexShrink:1 so a long list scrolls inside the sheet's cap (see OptionPickerModal).
  list: { flexGrow: 0, flexShrink: 1 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingHorizontal: spacing.sm,
    borderWidth: 1, borderRadius: radius.md, marginBottom: spacing.xs,
  },
  optionText: { flex: 1 },
  checkbox: { width: 22, height: 22, borderRadius: 5, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tick: { fontSize: 14, fontWeight: '700' },
  empty: { paddingVertical: spacing.md },
  note: { marginTop: spacing.xs },
  amount: { marginTop: spacing.sm, gap: spacing.xs },
  amountInput: { marginBottom: 0 },
  actions: { marginTop: spacing.sm, gap: spacing.xs },
  done: { gap: spacing.sm, paddingBottom: spacing.sm },
});
