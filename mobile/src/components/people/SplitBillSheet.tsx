import { useRef, useState } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, type BillSplit, type SplitMode, type SplitPart, type SplitRequest } from '../../api/endpoints';
import { AppModal } from '../AppModal';
import { AppSwitch } from '../AppSwitch';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { toUserMessage } from '../../lib/apiError';
import { fromLocalDateString, withSep } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import { divideByParts, divideEqually, partsFit } from '../../lib/splitMath';
import { radius, spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';
import { WhosePicker } from './WhosePicker';

/** The server's limits on one split (PeopleDtos.SplitRequest / PartRequest). */
const MAX_PEOPLE = 20;
const MAX_PARTS = 100;

const MODES: { mode: SplitMode; label: string }[] = [
  { mode: 'EQUAL', label: 'Equally' },
  { mode: 'AMOUNT', label: 'By amount' },
  { mode: 'PARTS', label: 'By parts' },
];

/** One person on the sheet: a saved part (partId), one of the user's people, or someone new by name. */
interface Row {
  key: string;
  partId?: string;
  personKey?: string;
  newName?: string;
  label: string;
  /** As typed, By amount. */
  amount: string;
  /** By parts. */
  parts: number;
}

function dayMonth(date: string): string {
  return withSep(fromLocalDateString(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
}

/** A typed amount in rupees, read as the share field reads one (1,000 and 1000.50 included), or NaN. */
function typedAmount(text: string): number {
  const read = readShareAmount(text, Number.MAX_SAFE_INTEGER / 100);
  return read.ok ? read.amount : NaN;
}

function rowsOf(split: BillSplit): Row[] {
  return split.parts.map((p) => ({
    key: p.partId, partId: p.partId, personKey: p.personKey, label: p.label, amount: amountText(p.amount), parts: p.parts ?? 1,
  }));
}

/** Where a saved part stands: the chip's words, and the sentence a screen reader says. */
function status(p: SplitPart): { chip: string; sentence: string } {
  if (p.letGo) return { chip: 'let go', sentence: `You let ${p.label}'s part go.` };
  if (p.left <= 0 && p.letGoOnPersonPage > 0) return { chip: 'let go', sentence: `You let ${p.label}'s part go.` };
  if (p.left <= 0) return { chip: 'paid ✓', sentence: `${p.label} has paid their part.` };
  if (p.paid > 0) return { chip: `${exactRupees(p.left)} left`, sentence: `${p.label} has ${exactRupees(p.left)} left to pay.` };
  return { chip: 'waiting', sentence: `${p.label} hasn't paid yet.` };
}

/**
 * Split a bill (people spec Part 7), the phone form of the web's SplitBillModal: equally, by amount or
 * by parts. A split bill opens filled in; Save replaces its parts (a kept part keeps its payments).
 * Each saved part can be marked paid, by money that came in or in cash, or let go. Add someone and
 * Mark paid draw inside this sheet, never as a second native modal (stacked native modals freeze iOS).
 */
/** What the sheet needs of the bill: Insights opens it from a question, with no full transaction. */
export type SplitBill = Pick<Transaction, 'id' | 'amount' | 'date' | 'description' | 'merchant'>;

export function SplitBillSheet({ transaction: t, onClose, onLinkIt }: {
  transaction: SplitBill;
  onClose: () => void;
  /** "Money already received from someone? Link it": the older flow, which links a credit as a share.
   *  The host closes this sheet first. */
  onLinkIt: () => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const splitKey = ['people', 'split', t.id];
  const splitQ = useQuery({ queryKey: splitKey, queryFn: () => peopleApi.billSplit(t.id), retry: false });
  const data = splitQ.data;

  const [mode, setMode] = useState<SplitMode>('EQUAL');
  const [userParts, setUserParts] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  // People Part 7c: "Repeat every month". An older server sends no repeats, and gets no switch.
  const [repeat, setRepeat] = useState(false);
  // Changed since the split was loaded or saved: per-part actions wait for a save.
  const [edited, setEdited] = useState(false);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [cash, setCash] = useState<string | null>(null);
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);
  const nextKey = useRef(0);

  // What the server holds, each time it changes, unless the user has edits of their own on screen
  // (set while rendering, React's way to follow a value without an effect).
  const [seededFrom, setSeededFrom] = useState<BillSplit | null>(null);
  if (data && data !== seededFrom && !edited) {
    setSeededFrom(data);
    setMode(data.mode ?? 'EQUAL');
    setUserParts(data.userParts ?? 1);
    setRows(rowsOf(data));
    setRepeat(data.repeats ?? false);
  }

  async function write(call: () => Promise<BillSplit | void>, done: string, after?: () => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    try {
      const result = await call();
      hapticSuccess();
      invalidateFinancialData(queryClient);
      if (result) {
        setEdited(false);
        queryClient.setQueryData(splitKey, result);
      }
      setPaying(null);
      setCash(null);
      // The button pressed may be gone after the refresh: say the outcome out loud.
      AccessibilityInfo.announceForAccessibility(done);
      after?.();
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "Couldn't save that. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const edit = (change: () => void) => {
    change();
    setEdited(true);
    setPaying(null);
    setCash(null);
    setFailed(null);
  };

  const link = (label: string, onPress: () => void, a11y?: string) => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled: busy }}
      hitSlop={8}
      style={[styles.link, busy && styles.disabled]}
    >
      <Text style={[typography.labelS, { color: c.primary }]}>{label}</Text>
    </Pressable>
  );

  let body: React.ReactNode;
  if (!data) {
    body = (
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>
        {splitQ.isError ? "Couldn't load this split. Close and try again." : 'Loading…'}
      </Text>
    );
  } else if (!data.canSplit && data.mode == null) {
    body = <Text style={[typography.bodyM, { color: c.ink }]}>{data.cannotSplitReason ?? "This payment can't be split."}</Text>;
  } else {
    const available = data.available;
    const amounts = rows.map((r) => typedAmount(r.amount));
    const preview = mode === 'EQUAL' ? divideEqually(available, rows.length)
      : mode === 'PARTS' ? divideByParts(available, rows.map((r) => r.parts), userParts)
      : null;
    const fit = partsFit(available, amounts.filter((n) => !Number.isNaN(n)));
    const each = preview ? preview.each : amounts;
    const yours = preview ? preview.yours : fit.yours;
    const over = preview ? 0 : fit.over;
    const fits = rows.length > 0 && rows.length <= MAX_PEOPLE && over === 0 && each.every((n) => !Number.isNaN(n) && n > 0);
    const savedParts = new Map(data.parts.map((p) => [p.partId, p]));

    const switchMode = (next: SplitMode) => edit(() => {
      // By amount starts from what the sheet showed, so switching keeps the division.
      if (next === 'AMOUNT') setRows(rows.map((r, i) => ({ ...r, amount: Number.isNaN(each[i]) ? r.amount : amountText(each[i]) })));
      setMode(next);
    });
    const add = (who: { personKey: string } | { newName: string }, label: string) => {
      if ('personKey' in who && rows.some((r) => r.personKey === who.personKey)) {
        setFailed(`${label} is already in this split.`);
        setAdding(false);
        return;
      }
      edit(() => {
        setRows([...rows, { key: `new-${nextKey.current++}`, ...who, label, amount: '', parts: 1 }]);
        setAdding(false);
      });
    };
    const request = (): SplitRequest => ({
      mode,
      userParts: mode === 'PARTS' ? userParts : 1,
      parts: rows.map((r) => ({
        ...(r.partId ? { partId: r.partId } : r.personKey ? { personKey: r.personKey } : { newName: r.newName }),
        ...(mode === 'AMOUNT' ? { amount: typedAmount(r.amount) } : {}),
        ...(mode === 'PARTS' ? { parts: r.parts } : {}),
      })),
      ...(data.repeats !== undefined ? { repeat } : {}),
    });
    const stepper = (label: string, value: number, min: number, set: (n: number) => void) => (
      <View style={styles.stepper}>
        <Pressable onPress={() => edit(() => set(value - 1))} disabled={busy || value <= min} accessibilityRole="button"
          accessibilityLabel={`Fewer parts for ${label}`} accessibilityState={{ disabled: busy || value <= min }} hitSlop={6}
          style={[styles.step, { borderColor: c.border }, (busy || value <= min) && styles.disabled]}>
          <Ionicons name="remove" size={16} color={c.ink} />
        </Pressable>
        <Text style={[typography.numberS, styles.stepValue, { color: c.ink }]}>{value}</Text>
        <Pressable onPress={() => edit(() => set(value + 1))} disabled={busy || value >= MAX_PARTS} accessibilityRole="button"
          accessibilityLabel={`More parts for ${label}`} accessibilityState={{ disabled: busy || value >= MAX_PARTS }} hitSlop={6}
          style={[styles.step, { borderColor: c.border }, (busy || value >= MAX_PARTS) && styles.disabled]}>
          <Ionicons name="add" size={16} color={c.ink} />
        </Pressable>
      </View>
    );

    body = (
      <>
        {available < data.billAmount ? (
          <Text style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>
            {`${exactRupees(data.billAmount - available)} of this is linked as shares already, so the split is of ${exactRupees(available)}.`}
          </Text>
        ) : null}
        <View style={styles.tabs} accessibilityRole="tablist">
          {MODES.map((m) => {
            const active = mode === m.mode;
            return (
              <Pressable key={m.mode} onPress={() => !active && switchMode(m.mode)} disabled={busy}
                accessibilityRole="tab" accessibilityLabel={m.label} accessibilityState={{ selected: active, disabled: busy }}
                style={[styles.tab, { borderColor: c.border }, active && { backgroundColor: c.primary, borderColor: c.primary }]}>
                <Text style={[typography.labelS, { color: active ? c.onPrimary : c.ink }]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View testID="split-row-You" style={styles.row}>
          <Text style={[typography.bodyM, styles.rowName, { color: c.ink }]}>You</Text>
          {mode === 'PARTS' ? stepper('you', userParts, 0, setUserParts) : null}
          <Text style={[typography.numberS, styles.rowAmount, { color: c.ink }]}>{exactRupees(yours)}</Text>
        </View>
        {rows.map((r, i) => {
          const saved = r.partId ? savedParts.get(r.partId) : undefined;
          const where = saved ? status(saved) : null;
          return (
            <View key={r.key} testID={`split-row-${r.label}`} style={[styles.person, { borderTopColor: c.border }]}>
              <View style={styles.row}>
                <View style={styles.rowName}>
                  <Text style={[typography.bodyM, { color: c.ink }]} numberOfLines={1}>{r.label}</Text>
                  {where ? (
                    <Text accessibilityLabel={where.sentence} style={[typography.bodyS, { color: c.mutedInk }]}>{where.chip}</Text>
                  ) : null}
                </View>
                {mode === 'PARTS' ? stepper(r.label, r.parts, 1, (n) => setRows(rows.map((x) => (x.key === r.key ? { ...x, parts: n } : x)))) : null}
                {mode === 'AMOUNT' ? (
                  <TextInput
                    accessibilityLabel={`Amount for ${r.label}`}
                    keyboardType="decimal-pad"
                    value={r.amount}
                    editable={!busy}
                    onChangeText={(text) => edit(() => setRows(rows.map((x) => (x.key === r.key ? { ...x, amount: text } : x))))}
                    style={[styles.amountInput, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]}
                  />
                ) : (
                  <Text style={[typography.numberS, styles.rowAmount, { color: c.ink }]}>{exactRupees(each[i])}</Text>
                )}
                <Pressable onPress={() => edit(() => setRows(rows.filter((x) => x.key !== r.key)))} disabled={busy}
                  accessibilityRole="button" accessibilityLabel={`Remove ${r.label}`} hitSlop={8} style={styles.remove}>
                  <Ionicons name="close" size={18} color={c.mutedInk} />
                </Pressable>
              </View>
              {saved && !edited ? (
                <PartActions part={saved} busy={busy} paying={paying === saved.partId} cash={paying === saved.partId ? cash : null}
                  link={link}
                  onPay={() => { setPaying(saved.partId); setCash(null); setFailed(null); }}
                  onCash={setCash}
                  onCancel={() => { setPaying(null); setCash(null); }}
                  write={(call, done) => void write(call, done)} />
              ) : null}
            </View>
          );
        })}

        {adding ? (
          <WhosePicker txnId={`split:${t.id}`} disabled={busy} find={peopleApi.splitCandidates} onPick={add} onClose={() => setAdding(false)} />
        ) : rows.length < MAX_PEOPLE ? (
          <Pressable onPress={() => { setFailed(null); setAdding(true); }} disabled={busy} accessibilityRole="button"
            accessibilityLabel="Add someone" style={[styles.add, busy && styles.disabled]}>
            <Ionicons name="person-add-outline" size={18} color={c.primary} />
            <Text style={[typography.labelS, { color: c.primary }]}>Add someone</Text>
          </Pressable>
        ) : null}

        <Text style={[typography.numberS, styles.total, { color: over > 0 ? c.dangerInk : c.ink }]}>
          {over > 0 ? `${exactRupees(over)} over` : `Total ${exactRupees(available)} ✓`}
        </Text>
        {edited && data.parts.length > 0 ? (
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>Save first to mark parts paid.</Text>
        ) : null}

        {data.repeats !== undefined ? (
          <View style={styles.repeat}>
            <View style={styles.repeatRow}>
              <Text style={[typography.bodyM, styles.repeatLabel, { color: c.ink }]}>Repeat every month</Text>
              <AppSwitch
                value={repeat}
                onValueChange={(on) => edit(() => setRepeat(on))}
                disabled={busy}
                trackColor={{ true: c.primary, false: c.border }}
                thumbColor={repeat ? c.onPrimary : undefined}
                accessibilityLabel="Repeat every month"
              />
            </View>
            {repeat ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>Later bills to the same payee, in the same category, are split this way too.</Text>
            ) : data.repeats ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>Save to stop repeating. Bills already split stay split.</Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.actions}>
          <Button label="Save" disabled={busy || !fits} onPress={() => void write(() => peopleApi.saveBillSplit(t.id, request()), 'Split saved.')} />
          {data.mode != null && !confirmingUndo ? (
            <Button label="Undo split" variant="secondary" disabled={busy} onPress={() => setConfirmingUndo(true)} />
          ) : null}
        </View>
        {confirmingUndo ? (
          <View style={[styles.confirm, { borderColor: c.border }]}>
            <Text style={[typography.bodyS, { color: c.ink }]}>
              {`Undo this split? Its parts, and any payments marked on them, are removed.${data.repeats ? ' Other months keep their splits, and later bills still repeat.' : ''}`}
            </Text>
            <Button label="Yes, undo it" disabled={busy}
              onPress={() => void write(() => peopleApi.undoBillSplit(t.id), 'Split undone.', () => {
                void queryClient.invalidateQueries({ queryKey: splitKey });
                onClose();
              })} />
            <Button label="Keep it" variant="secondary" disabled={busy} onPress={() => setConfirmingUndo(false)} />
          </View>
        ) : null}

        <View style={styles.linkLine}>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>Money already received from someone?</Text>
          {link('Link it', onLinkIt)}
        </View>
      </>
    );
  }

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={busy ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable
          style={styles.backdrop}
          onPress={busy ? undefined : onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text style={[typography.cardTitle, styles.flex, { color: c.ink }]} accessibilityRole="header">Split this bill</Text>
            <Pressable onPress={onClose} disabled={busy} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} style={styles.link}>
              <Ionicons name="close" size={22} color={c.mutedInk} />
            </Pressable>
          </View>
          <Text style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>
            {`${t.merchant || t.description} · ${exactRupees(Math.abs(t.amount))} · ${dayMonth(t.date)}`}
          </Text>
          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            {body}
            {failed ? (
              <Text accessibilityRole="alert" style={[typography.bodyS, styles.note, { color: c.dangerInk }]}>{failed}</Text>
            ) : null}
          </ScrollView>
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

/** A saved part's payments (each with Undo), and Mark paid / Let go, or Undo let go. */
function PartActions({ part, busy, paying, cash, link, onPay, onCash, onCancel, write }: {
  part: SplitPart;
  busy: boolean;
  paying: boolean;
  /** The cash amount being typed, or null when the credit list shows. */
  cash: string | null;
  link: (label: string, onPress: () => void, a11y?: string) => React.ReactNode;
  onPay: () => void;
  onCash: (text: string | null) => void;
  onCancel: () => void;
  write: (call: () => Promise<BillSplit>, done: string) => void;
}) {
  const c = useTheme();
  const creditsQ = useQuery({
    queryKey: ['people', 'split-credits', part.partId],
    queryFn: () => peopleApi.partCredits(part.partId),
    enabled: paying && cash === null,
    retry: false,
  });
  const cashAmount = cash === null ? NaN : typedAmount(cash);
  const credits = creditsQ.data ?? [];
  return (
    <View style={styles.partActions}>
      {part.payments.map((p) => {
        const words = p.creditId ? `${exactRupees(p.amount)} paid ${dayMonth(p.date)}` : `${exactRupees(p.amount)} in cash`;
        return (
          <View key={p.paymentId} style={styles.row}>
            <Text style={[typography.bodyS, styles.rowName, { color: c.mutedInk }]}>
              {p.creditId ? words : `${words} · ${dayMonth(p.date)}`}
            </Text>
            {link('Undo', () => write(() => peopleApi.unpayPart(p.paymentId), 'Payment taken off.'), `Undo ${words}`)}
          </View>
        );
      })}
      {part.cashOnPersonPage > 0 && (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>
          {`${exactRupees(part.cashOnPersonPage)} in cash, marked on their page`}
        </Text>
      )}
      {(part.paidBackOnPersonPage ?? 0) > 0 && (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>
          {`${exactRupees(part.paidBackOnPersonPage ?? 0)} paid back, marked on their page`}
        </Text>
      )}
      {part.letGoOnPersonPage > 0 && (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>
          {`${exactRupees(part.letGoOnPersonPage)} let go on their page`}
        </Text>
      )}
      {part.letGo ? (
        <View style={styles.row}>{link('Undo let go', () => write(() => peopleApi.undoLetPartGo(part.partId), 'Let go undone.'))}</View>
      ) : part.left > 0 && !paying ? (
        <View style={styles.row}>
          {link('Mark paid', onPay)}
          {link('Let go', () => write(() => peopleApi.letPartGo(part.partId), 'Let go.'))}
        </View>
      ) : null}
      {paying && cash === null ? (
        <View style={[styles.confirm, { borderColor: c.border }]}>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`Which money paid ${part.label}'s part?`}</Text>
          {creditsQ.isLoading ? (
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>Loading…</Text>
          ) : creditsQ.isError && !creditsQ.data ? (
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>Couldn't load the money that came in.</Text>
          ) : credits.length === 0 ? (
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>No money came in around then.</Text>
          ) : (
            credits.map((cr) => {
              const words = `${cr.label} · ${dayMonth(cr.date)} · ${exactRupees(cr.remaining)}`;
              // People Part 7b: the money the Insights question would offer for this part, listed first.
              const spoken = cr.suggested ? `${words}, suggested` : words;
              return (
                <Pressable key={cr.creditId} onPress={() => write(() => peopleApi.payPart(part.partId, { creditId: cr.creditId }), 'Marked paid.')}
                  disabled={busy} accessibilityRole="button" accessibilityLabel={spoken}
                  style={[styles.credit, { borderColor: c.border }, busy && styles.disabled]}>
                  <Text style={[typography.bodyM, { color: c.ink }]}>{words}</Text>
                  {cr.suggested ? <Text style={[typography.bodyS, { color: c.primary, fontWeight: '600' }]}>Suggested</Text> : null}
                </Pressable>
              );
            })
          )}
          <View style={styles.row}>
            {link('Paid in cash', () => onCash(amountText(part.left)))}
            {link('Cancel', onCancel)}
          </View>
        </View>
      ) : null}
      {paying && cash !== null ? (
        <View style={styles.row}>
          <TextInput
            accessibilityLabel={`Cash from ${part.label}`}
            keyboardType="decimal-pad"
            value={cash}
            editable={!busy}
            onChangeText={onCash}
            style={[styles.amountInput, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]}
          />
          <Button label="Save cash" disabled={busy || Number.isNaN(cashAmount) || cashAmount <= 0}
            onPress={() => write(() => peopleApi.payPart(part.partId, { creditId: null, amount: cashAmount }), 'Marked paid in cash.')} />
          {link('Cancel', onCancel)}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  repeat: { marginTop: spacing.sm, gap: spacing.xs },
  repeatRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  repeatLabel: { flex: 1 },
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  note: { marginTop: 2, marginBottom: spacing.sm },
  tabs: { flexDirection: 'row', gap: spacing.xs, marginBottom: spacing.sm },
  tab: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  rowName: { flex: 1 },
  rowAmount: { minWidth: 88, textAlign: 'right' },
  person: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs },
  amountInput: { minWidth: 96, minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, textAlign: 'right' },
  // 44pt minimum touch target (Apple HIG).
  remove: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  step: { minWidth: 44, minHeight: 44, borderWidth: 1, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 20, textAlign: 'center' },
  partActions: { paddingLeft: spacing.sm, gap: 2 },
  link: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
  total: { marginTop: spacing.sm },
  actions: { marginTop: spacing.sm, gap: spacing.xs },
  confirm: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs, marginTop: spacing.xs },
  credit: { minHeight: 44, justifyContent: 'center', borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm },
  linkLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  disabled: { opacity: 0.5 },
});
