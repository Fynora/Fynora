import { useEffect, useMemo, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { eventsApi, transactionsApi, type TripEvent } from '../../api/endpoints';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { toUserMessage } from '../../lib/apiError';
import { MAX_BILLS_AT_ONCE, dayMonth, isTaken, toggleChosen } from '../../lib/events';
import { fmtCurrency } from '../../lib/format';
import { rowTitle } from '../../lib/ledgerRows';
import { radius, spacing, typography, useTheme } from '../../theme';

const PAGE_SIZE = 50;

/**
 * Add the user's payments to an event (people spec Part 16), from the trip screen, which has no other
 * modal open. It opens on the event's dates when it has them; "All dates" is one tap away, since a
 * flight is often booked months before the trip. Mirrors the web's EventBillPicker.
 */
export function EventBillPicker({ event, onClose }: { event: TripEvent; onClose: () => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const hasDates = event.startDate !== null || event.endDate !== null;
  const [allDates, setAllDates] = useState(!hasDates);
  const [keyword, setKeyword] = useState('');
  const [searchFor, setSearchFor] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inEvent = useMemo(() => new Set(event.bills.map((b) => b.txnId)), [event.bills]);

  // The search waits for a pause in typing, so each letter is not a request.
  useEffect(() => {
    const timer = setTimeout(() => setSearchFor(keyword.trim()), 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  const paymentsQ = useInfiniteQuery({
    queryKey: ['people', 'events', 'pick', event.id, allDates, searchFor],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => transactionsApi.search({
      type: 'EXPENSE',
      status: 'OK',
      dateFrom: allDates ? undefined : event.startDate ?? undefined,
      dateTo: allDates ? undefined : event.endDate ?? undefined,
      keyword: searchFor || undefined,
      page: pageParam,
      size: PAGE_SIZE,
    }),
    getNextPageParam: (last) => (last.page + 1 < last.totalPages ? last.page + 1 : undefined),
  });
  const payments = paymentsQ.data?.pages.flatMap((p) => p.content) ?? [];
  const full = chosen.length >= MAX_BILLS_AT_ONCE;

  const toggle = (id: string) => setChosen((cur) => toggleChosen(cur, id));

  async function add(move: boolean) {
    setBusy(true);
    setFailed(null);
    setAsking(false);
    try {
      await eventsApi.addBills(event.id, chosen, move);
      await queryClient.invalidateQueries({ queryKey: ['people', 'events'] });
      onClose();
    } catch (err) {
      if (!move && isTaken(err)) setAsking(true);
      else setFailed(toUserMessage(err, "Couldn't add those payments. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const chip = (label: string, on: boolean, press: () => void) => (
    <Pressable onPress={press} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={[styles.chip, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primaryLight : 'transparent' }]}>
      <Text style={[typography.labelS, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );

  let empty: string | null = null;
  if (paymentsQ.isLoading) empty = 'Loading payments…';
  else if (!paymentsQ.data) empty = "Couldn't load your payments.";
  else if (payments.length === 0) empty = 'No payments here.';

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={busy ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable style={styles.backdrop} onPress={busy ? undefined : onClose} accessible={false}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{`Add payments to ${event.name}`}</Text>
          {hasDates ? (
            <View style={styles.chips}>
              {chip('Trip dates', !allDates, () => setAllDates(false))}
              {chip('All dates', allDates, () => setAllDates(true))}
            </View>
          ) : null}
          <TextInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder="Search payments"
            placeholderTextColor={c.mutedInk}
            accessibilityLabel="Search payments"
            style={[styles.search, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]}
          />
          <FlatList
            data={empty ? [] : payments}
            keyExtractor={(t) => t.id}
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={empty ? <Text style={[typography.bodyM, styles.empty, { color: c.mutedInk }]}>{empty}</Text> : undefined}
            renderItem={({ item: t }) => {
              const already = inEvent.has(t.id);
              const checked = already || chosen.includes(t.id);
              const off = already || busy || (full && !checked);
              const title = rowTitle(t);
              const amount = fmtCurrency(Math.abs(t.amount));
              return (
                <Pressable
                  onPress={() => toggle(t.id)}
                  disabled={off}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`${title}, ${dayMonth(t.date)}, ${amount}`}
                  accessibilityState={{ checked, disabled: off }}
                  style={[styles.option, { borderColor: checked ? c.primary : c.border }]}
                >
                  <View style={[styles.checkbox, { borderColor: checked ? c.primary : c.border, backgroundColor: checked ? c.primary : 'transparent' }]}>
                    {checked ? <Text style={[styles.tick, { color: c.onPrimary }]}>✓</Text> : null}
                  </View>
                  <View style={styles.grow}>
                    <Text numberOfLines={1} style={[typography.labelM, { color: c.ink }]}>{title}</Text>
                    <Text style={[typography.bodyS, { color: c.mutedInk }]}>{already ? `${dayMonth(t.date)} · in this event` : dayMonth(t.date)}</Text>
                  </View>
                  <Text style={[typography.numberS, { color: c.ink }]}>{amount}</Text>
                </Pressable>
              );
            }}
            ListFooterComponent={paymentsQ.hasNextPage ? (
              <View style={styles.more}>
                <Button label="Load more" variant="secondary" loading={paymentsQ.isFetchingNextPage}
                  onPress={() => void paymentsQ.fetchNextPage()} />
              </View>
            ) : undefined}
          />
          {full ? <Text style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>Up to 200 at a time.</Text> : null}
          {asking ? (
            <View style={styles.ask}>
              <Text style={[typography.bodyS, { color: c.ink }]}>One of these is in another event. Move it here?</Text>
              <View style={styles.buttons}>
                <Button label="Move" disabled={busy} onPress={() => void add(true)} />
                <Pressable onPress={() => setAsking(false)} disabled={busy} accessibilityRole="button" accessibilityLabel="Cancel move" hitSlop={8}>
                  <Text style={[typography.labelM, { color: c.primary }]}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {failed ? <Text accessibilityRole="alert" style={[typography.bodyS, styles.note, { color: c.dangerInk }]}>{failed}</Text> : null}
          <View style={[styles.buttons, styles.note]}>
            <Button label={chosen.length === 0 ? 'Add' : `Add ${chosen.length}`} disabled={busy || chosen.length === 0 || asking}
              loading={busy} onPress={() => void add(false)} />
            <Button label="Cancel" variant="secondary" disabled={busy} onPress={onClose} />
          </View>
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '85%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md, paddingTop: spacing.md,
  },
  chips: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.sm },
  chip: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, minHeight: 32, justifyContent: 'center' },
  search: { minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, marginVertical: spacing.sm },
  // flexShrink:1 so a long list scrolls inside the sheet's cap (as BillPickerSheet).
  list: { flexGrow: 0, flexShrink: 1 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingHorizontal: spacing.sm,
    borderWidth: 1, borderRadius: radius.md, marginBottom: spacing.xs,
  },
  checkbox: { width: 22, height: 22, borderRadius: 5, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tick: { fontSize: 14, fontWeight: '700' },
  grow: { flex: 1 },
  empty: { paddingVertical: spacing.md },
  more: { alignSelf: 'flex-start', marginVertical: spacing.sm },
  ask: { gap: spacing.sm, marginTop: spacing.sm },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  note: { marginTop: spacing.sm },
});
