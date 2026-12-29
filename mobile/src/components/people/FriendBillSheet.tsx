import { useRef, useState } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { categoriesApi, eventsApi, peopleApi, type OtherBill, type SplitMode, type TripEvent } from '../../api/endpoints';
import { AppModal } from '../AppModal';
import { AppSwitch } from '../AppSwitch';
import { Button } from '../Button';
import { DateField } from '../DateField';
import { GlassSurface } from '../GlassSurface';
import { TextInput } from '../TextInput';
import { toUserMessage } from '../../lib/apiError';
import { todayLocal } from '../../lib/dueDate';
import { friendBillParts, otherBillRequest, type FriendBillForm } from '../../lib/events';
import { fromLocalDateString } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import { partsFit } from '../../lib/splitMath';
import { radius, spacing, typography, useTheme } from '../../theme';
import { WhosePicker } from './WhosePicker';

/** The server's limits on a friend's bill (PeopleDtos.OtherBillRequest). */
const MAX_PEOPLE = 20;
const MAX_PARTS = 100;
const MAX_NOTE = 60;

const MODES: { mode: SplitMode; label: string }[] = [
  { mode: 'EQUAL', label: 'Equally' },
  { mode: 'AMOUNT', label: 'By amount' },
  { mode: 'PARTS', label: 'By parts' },
];

type Who = { key: string; label: string } | { newName: string; label: string };

/** Someone on the bill other than the payer and the user. */
interface Row { rowKey: string; who: Who; amount: string; parts: number }

/** A typed amount in rupees (1,000 and 1000.50 included), or NaN. */
const typed = (text: string): number => {
  const read = readShareAmount(text, Number.MAX_SAFE_INTEGER / 100);
  return read.ok ? read.amount : NaN;
};

const whoOf = (pick: { personKey: string } | { newName: string }, label: string): Who =>
  'personKey' in pick ? { key: pick.personKey, label } : { newName: pick.newName, label };

/**
 * "Someone else paid" (people spec Part 16, section 6): a bill a friend paid on the trip, with the user's part
 * and anyone else's. The payer's part is what is left over and is never typed. Mirrors the web's
 * FriendBillForm. The category list opens inside this sheet, never as a second modal. {@code onSaved} gets the
 * trip as the server returns it after a save or delete.
 */
export function FriendBillSheet({ eventId, bill, onClose, onSaved }: {
  eventId: string;
  bill?: OtherBill;
  onClose: () => void;
  onSaved: (trip: TripEvent) => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const mine = bill?.parts.find((p) => p.personKey == null);
  const today = todayLocal();

  const [payer, setPayer] = useState<Who | null>(bill ? { key: bill.payerKey, label: bill.payerName } : null);
  const [pickingPayer, setPickingPayer] = useState(false);
  const [note, setNote] = useState(bill?.note ?? '');
  const [totalText, setTotalText] = useState(bill ? amountText(bill.total) : '');
  const [date, setDate] = useState(bill?.date ?? today);
  const [category, setCategory] = useState<{ id: string; name: string } | null>(
    bill?.categoryId ? { id: bill.categoryId, name: bill.category ?? 'Category' } : null);
  const [pickingCategory, setPickingCategory] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState('');
  const [mode, setMode] = useState<SplitMode>(bill?.mode ?? 'EQUAL');
  const [payerParts, setPayerParts] = useState(bill?.payerParts ?? 1);
  const [includeMe, setIncludeMe] = useState(bill ? mine != null : true);
  const [myParts, setMyParts] = useState(mine?.parts ?? 1);
  const [myAmount, setMyAmount] = useState(mine ? amountText(mine.amount) : '');
  const nextKey = useRef(0);
  const [rows, setRows] = useState<Row[]>(() => (bill?.parts ?? []).filter((p) => p.personKey != null).map((p, i) => ({
    rowKey: `saved-${i}`, who: { key: p.personKey as string, label: p.name }, amount: amountText(p.amount), parts: p.parts ?? 1,
  })));
  const [adding, setAdding] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);
  const locked = bill != null && !bill.editable;
  const categoriesQ = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list(), enabled: pickingCategory, retry: false });

  const total = typed(totalText);
  // The user's entry first when on the bill, then everyone else's, as the server reads them.
  const entries = mode === 'AMOUNT'
    ? [...(includeMe ? [typed(myAmount)] : []), ...rows.map((r) => typed(r.amount))]
    : [...(includeMe ? [myParts] : []), ...rows.map((r) => r.parts)];
  const division = Number.isNaN(total) ? null : mode === 'AMOUNT'
    ? { each: entries, payer: partsFit(total, entries.filter((n) => !Number.isNaN(n))).yours }
    : friendBillParts(total, mode, entries, payerParts);
  const over = division && mode === 'AMOUNT' ? partsFit(total, entries.filter((n) => !Number.isNaN(n))).over : 0;
  const mineShown = includeMe ? division?.each[0] : undefined;
  const othersShown = division ? division.each.slice(includeMe ? 1 : 0) : rows.map(() => NaN);
  const noteOk = note.trim() !== '' && note.trim().length <= MAX_NOTE;
  const fits = !locked && payer != null && noteOk && !Number.isNaN(total) && total > 0 && date !== '' && date <= today
    && entries.length > 0 && rows.length <= MAX_PEOPLE && over === 0 && division != null
    && division.each.every((n) => !Number.isNaN(n) && n > 0);

  const edit = (change: () => void) => {
    change();
    setFailed(null);
  };

  const onBill = (who: Who): boolean =>
    'key' in who && ((payer != null && 'key' in payer && payer.key === who.key) || rows.some((r) => 'key' in r.who && r.who.key === who.key));

  const add = (pick: { personKey: string } | { newName: string }, label: string) => {
    const who = whoOf(pick, label);
    setAdding(false);
    if (onBill(who)) { setFailed(`${label} is already on this bill.`); return; }
    edit(() => setRows([...rows, { rowKey: `new-${nextKey.current++}`, who, amount: '', parts: 1 }]));
  };

  const pickPayer = (pick: { personKey: string } | { newName: string }, label: string) => {
    const who = whoOf(pick, label);
    setPickingPayer(false);
    if ('key' in who && rows.some((r) => 'key' in r.who && r.who.key === who.key)) {
      setFailed(`${label} is already on this bill. Take them off first.`);
      return;
    }
    edit(() => setPayer(who));
  };

  const switchMode = (next: SplitMode) => edit(() => {
    // By amount starts from what the sheet showed, so switching keeps the division.
    if (next === 'AMOUNT' && division) {
      if (mineShown !== undefined && !Number.isNaN(mineShown)) setMyAmount(amountText(mineShown));
      setRows(rows.map((r, i) => (Number.isNaN(othersShown[i]) ? r : { ...r, amount: amountText(othersShown[i]) })));
    }
    setMode(next);
  });

  const form = (): FriendBillForm => ({
    payer: payer && 'key' in payer ? { key: payer.key } : { newName: payer?.newName ?? '' },
    date, total, note, categoryId: category?.id ?? null, mode, payerParts, includeMe, myParts, myAmount: typed(myAmount),
    others: rows.map((r) => ({ ...('key' in r.who ? { key: r.who.key } : { newName: r.who.newName }), amount: typed(r.amount), parts: r.parts })),
  });

  async function write(call: () => Promise<TripEvent>, done: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    try {
      const trip = await call();
      hapticSuccess();
      queryClient.setQueryData(['people', 'events', eventId], trip);
      invalidateFinancialData(queryClient);
      AccessibilityInfo.announceForAccessibility(done);
      onSaved(trip);
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "We couldn't save that. Please try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const save = () => void write(() => (bill
    ? eventsApi.updateOtherBill(eventId, bill.id, otherBillRequest(form()))
    : eventsApi.addOtherBill(eventId, otherBillRequest(form()))), 'Saved.');

  const stepper = (label: string, value: number, min: number, set: (n: number) => void) => {
    const fewerOff = busy || locked || value <= min;
    const moreOff = busy || locked || value >= MAX_PARTS;
    return (
      <View style={styles.stepper}>
        <Pressable onPress={() => edit(() => set(value - 1))} disabled={fewerOff} accessibilityRole="button"
          accessibilityLabel={`Fewer parts for ${label}`} accessibilityState={{ disabled: fewerOff }} hitSlop={6}
          style={[styles.step, { borderColor: c.border }, fewerOff && styles.disabled]}>
          <Ionicons name="remove" size={16} color={c.ink} />
        </Pressable>
        <Text style={[typography.numberS, styles.stepValue, { color: c.ink }]}>{value}</Text>
        <Pressable onPress={() => edit(() => set(value + 1))} disabled={moreOff} accessibilityRole="button"
          accessibilityLabel={`More parts for ${label}`} accessibilityState={{ disabled: moreOff }} hitSlop={6}
          style={[styles.step, { borderColor: c.border }, moreOff && styles.disabled]}>
          <Ionicons name="add" size={16} color={c.ink} />
        </Pressable>
      </View>
    );
  };
  const shown = (n: number | undefined) => (n === undefined || Number.isNaN(n) ? '—' : exactRupees(n));
  const amountField = (label: string, value: string, set: (v: string) => void) => (
    <TextInput accessibilityLabel={`Amount for ${label}`} keyboardType="decimal-pad" value={value} editable={!busy && !locked}
      onChangeText={(text) => edit(() => set(text))}
      style={[styles.amountInput, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]} />
  );
  const input = [styles.input, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }];
  const wanted = categoryQuery.trim().toLowerCase();
  const categoryList = (categoriesQ.data ?? []).filter((x) => !wanted || x.name.toLowerCase().includes(wanted));

  const body = pickingCategory ? (
    <View style={styles.stack}>
      <TextInput accessibilityLabel="Find a category" placeholder="Find a category" placeholderTextColor={c.mutedInk}
        value={categoryQuery} onChangeText={setCategoryQuery} style={input} />
      {categoriesQ.isLoading ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Loading…</Text> : null}
      {categoriesQ.isError ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{"We couldn't load your categories. Please try again."}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="No category" style={styles.option}
        onPress={() => { edit(() => setCategory(null)); setPickingCategory(false); }}>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>No category</Text>
      </Pressable>
      {categoryList.map((x) => (
        <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={x.name} style={[styles.option, { borderTopColor: c.border }]}
          onPress={() => { edit(() => setCategory({ id: x.id, name: x.name })); setPickingCategory(false); }}>
          <Text style={[typography.bodyM, { color: c.ink }]}>{x.name}</Text>
        </Pressable>
      ))}
      <Button label="Back" variant="secondary" onPress={() => setPickingCategory(false)} />
    </View>
  ) : (
    <View style={styles.stack}>
      {locked ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>
          {`You've paid ${bill.payerName} for this, so it can't be changed or deleted.`}
        </Text>
      ) : null}

      <View>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>Who paid</Text>
        {pickingPayer ? (
          <WhosePicker txnId={`friend-bill:${eventId}`} disabled={busy} find={peopleApi.splitCandidates}
            onPick={pickPayer} onClose={() => setPickingPayer(false)} />
        ) : payer ? (
          <View style={styles.row}>
            <Text numberOfLines={1} style={[typography.bodyM, styles.grow, { color: c.ink }]}>{payer.label}</Text>
            {!locked ? <Button label="Change" variant="link" disabled={busy} onPress={() => setPickingPayer(true)} /> : null}
          </View>
        ) : (
          <Button label="Who paid?" variant="secondary" disabled={busy} onPress={() => setPickingPayer(true)} />
        )}
      </View>

      <TextInput accessibilityLabel="What for" placeholder="What for" placeholderTextColor={c.mutedInk} value={note}
        maxLength={MAX_NOTE} editable={!busy && !locked} onChangeText={(t) => edit(() => setNote(t))} style={input} />
      <TextInput accessibilityLabel="Total" placeholder="Total" placeholderTextColor={c.mutedInk} keyboardType="decimal-pad"
        value={totalText} editable={!busy && !locked} onChangeText={(t) => edit(() => setTotalText(t))} style={input} />
      {!locked ? (
        <DateField label="Date" value={date} maximumDate={fromLocalDateString(today)}
          onChange={(value) => edit(() => setDate(value ?? today))} />
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`Category, ${category ? category.name : 'none'}`}
        disabled={busy || locked} onPress={() => { setCategoryQuery(''); setPickingCategory(true); }} style={styles.row}>
        <Text style={[typography.bodyS, styles.grow, { color: c.mutedInk }]}>Category (optional)</Text>
        <Text style={[typography.bodyM, { color: category ? c.ink : c.mutedInk }]}>{category ? category.name : 'None'}</Text>
        <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
      </Pressable>

      <View style={styles.tabs}>
        {MODES.map((m) => {
          const active = mode === m.mode;
          return (
            <Pressable key={m.mode} onPress={() => !active && switchMode(m.mode)} disabled={busy || locked}
              accessibilityRole="tab" accessibilityLabel={m.label} accessibilityState={{ selected: active, disabled: busy || locked }}
              style={[styles.tab, { borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primary : 'transparent' }]}>
              <Text style={[typography.labelM, { color: active ? c.onPrimary : c.ink }]}>{m.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.row}>
        <Text style={[typography.bodyM, styles.grow, { color: c.ink }]}>I was on this bill</Text>
        <AppSwitch value={includeMe} disabled={busy || locked} accessibilityLabel="I was on this bill"
          onValueChange={(on) => edit(() => setIncludeMe(on))} />
      </View>

      {payer ? (
        <View testID={`friend-row-${payer.label} (paid)`} style={styles.row}>
          <Text numberOfLines={1} style={[typography.bodyM, styles.grow, { color: c.ink }]}>{`${payer.label} (paid)`}</Text>
          {mode === 'PARTS' ? stepper(payer.label, payerParts, 0, setPayerParts) : null}
          <Text style={[typography.numberS, styles.rowAmount, { color: c.ink }]}>{shown(division?.payer)}</Text>
        </View>
      ) : null}
      {includeMe ? (
        <View testID="friend-row-You" style={[styles.row, styles.person, { borderTopColor: c.border }]}>
          <Text style={[typography.bodyM, styles.grow, { color: c.ink }]}>You</Text>
          {mode === 'PARTS' ? stepper('you', myParts, 1, setMyParts) : null}
          {mode === 'AMOUNT' ? amountField('You', myAmount, setMyAmount)
            : <Text style={[typography.numberS, styles.rowAmount, { color: c.ink }]}>{shown(mineShown)}</Text>}
        </View>
      ) : null}
      {rows.map((r, i) => (
        <View key={r.rowKey} testID={`friend-row-${r.who.label}`} style={[styles.row, styles.person, { borderTopColor: c.border }]}>
          <Text numberOfLines={1} style={[typography.bodyM, styles.grow, { color: c.ink }]}>{r.who.label}</Text>
          {mode === 'PARTS' ? stepper(r.who.label, r.parts, 1, (n) => setRows(rows.map((x) => (x.rowKey === r.rowKey ? { ...x, parts: n } : x)))) : null}
          {mode === 'AMOUNT'
            ? amountField(r.who.label, r.amount, (v) => setRows(rows.map((x) => (x.rowKey === r.rowKey ? { ...x, amount: v } : x))))
            : <Text style={[typography.numberS, styles.rowAmount, { color: c.ink }]}>{shown(othersShown[i])}</Text>}
          {!locked ? (
            <Pressable onPress={() => edit(() => setRows(rows.filter((x) => x.rowKey !== r.rowKey)))} disabled={busy}
              accessibilityRole="button" accessibilityLabel={`Remove ${r.who.label}`} hitSlop={8} style={styles.remove}>
              <Ionicons name="close" size={18} color={c.mutedInk} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {!locked ? (adding ? (
        <WhosePicker txnId={`friend-bill:${eventId}`} disabled={busy} find={peopleApi.splitCandidates} onPick={add} onClose={() => setAdding(false)} />
      ) : rows.length < MAX_PEOPLE ? (
        <Pressable onPress={() => { setFailed(null); setAdding(true); }} disabled={busy} accessibilityRole="button"
          accessibilityLabel="Add someone" style={[styles.row, busy && styles.disabled]}>
          <Ionicons name="add" size={18} color={c.primary} />
          <Text style={[typography.labelM, { color: c.primary }]}>Add someone</Text>
        </Pressable>
      ) : null) : null}
      {over > 0 ? <Text style={[typography.labelM, { color: c.dangerInk }]}>{`${exactRupees(over)} over`}</Text> : null}

      <View style={styles.actions}>
        <Button label="Save" disabled={busy || !fits} onPress={save} />
        {bill && !locked && !confirmingDelete ? (
          <Button label="Delete" variant="secondary" disabled={busy} onPress={() => setConfirmingDelete(true)} />
        ) : null}
      </View>
      {confirmingDelete && bill ? (
        <View style={[styles.confirm, { borderColor: c.border }]}>
          <Text style={[typography.bodyS, { color: c.ink }]}>{`Delete ${bill.note}? What you owe ${bill.payerName} for it goes too.`}</Text>
          <Button label="Yes, delete it" disabled={busy} onPress={() => void write(() => eventsApi.deleteOtherBill(eventId, bill.id), 'Deleted.')} />
          <Button label="Keep it" variant="secondary" disabled={busy} onPress={() => setConfirmingDelete(false)} />
        </View>
      ) : null}
    </View>
  );

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={busy ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable style={styles.backdrop} onPress={busy ? undefined : onClose} accessible={false}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text style={[typography.cardTitle, styles.flex, { color: c.ink }]} accessibilityRole="header">
              {pickingCategory ? 'Category' : bill ? 'A bill someone else paid' : 'Someone else paid'}
            </Text>
            <Pressable onPress={onClose} disabled={busy} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} style={styles.link}>
              <Ionicons name="close" size={22} color={c.mutedInk} />
            </Pressable>
          </View>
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

const styles = StyleSheet.create({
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
  stack: { gap: spacing.sm, paddingBottom: spacing.sm },
  note: { marginTop: 2, marginBottom: spacing.sm },
  input: { minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm },
  tabs: { flexDirection: 'row', gap: spacing.xs },
  tab: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  grow: { flex: 1 },
  rowAmount: { minWidth: 88, textAlign: 'right' },
  person: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs },
  amountInput: { minWidth: 96, minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, textAlign: 'right' },
  // 44pt minimum touch target (Apple HIG).
  remove: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  step: { minWidth: 44, minHeight: 44, borderWidth: 1, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 20, textAlign: 'center' },
  option: { minHeight: 44, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'transparent' },
  link: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  actions: { gap: spacing.xs, marginTop: spacing.sm },
  confirm: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs },
  disabled: { opacity: 0.5 },
});
