import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { eventsApi, type EventBill, type EventPerson, type EventRequest, type OtherBill, type TripEvent } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { BillPickerSheet } from '../components/people/BillPickerSheet';
import { EventBillPicker } from '../components/people/EventBillPicker';
import { EventForm } from '../components/people/EventForm';
import { FriendBillSheet } from '../components/people/FriendBillSheet';
import { TripSettleSheet } from '../components/people/TripSettleSheet';
import { SplitBillSheet } from '../components/people/SplitBillSheet';
import { SkeletonCard } from '../components/skeletons/Skeletons';
import { toUserMessage } from '../lib/apiError';
import { dateRange, dayMonth, figureRows } from '../lib/events';
import { fmtCurrency } from '../lib/format';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { usePreventScreenCapture } from '../lib/screenCapture';
import type { MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../theme';

const STATUS_WORD = { ACTIVE: 'Active', FINISHED: 'Finished', ARCHIVED: 'Archived' } as const;

/** Whether the server said there is no such event (deleted elsewhere, or someone else's id). */
function isGone(err: unknown): boolean {
  return (err as { response?: { status?: number } } | null)?.response?.status === 404;
}

/** R3: both sides when both are owed, so the trip shows what nets out. */
function personLine(p: EventPerson): { text: string; tone: 'success' | 'danger' | 'muted' | 'ink' } {
  if (p.owedToYou > 0 && p.youOwe > 0) return { text: `owes you ${fmtCurrency(p.owedToYou)} · you owe ${fmtCurrency(p.youOwe)}`, tone: 'ink' };
  if (p.owedToYou > 0) return { text: `owes you ${fmtCurrency(p.owedToYou)}`, tone: 'success' };
  if (p.youOwe > 0) return { text: `you owe ${fmtCurrency(p.youOwe)}`, tone: 'danger' };
  return { text: 'settled', tone: 'muted' };
}

export function EventScreen({ route }: { route: RouteProp<MoreStackParamList, 'Event'> }) {
  // A new event's id is a new screen's worth of state: nothing carries over from the last one.
  return <EventPage key={route.params.eventId} eventId={route.params.eventId} />;
}

/**
 * One event (people spec Part 16, section 7): what the trip cost, the user's share, who owes what,
 * office money apart, and its payments. Every figure is the server's. Mirrors the web's Event page.
 */
function EventPage({ eventId }: { eventId: string }) {
  // What a trip cost and who owes what: a money screen.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const queryClient = useQueryClient();
  const eventQ = useQuery({ queryKey: ['people', 'events', eventId], queryFn: () => eventsApi.get(eventId) });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<EventBill | null>(null);
  const [linking, setLinking] = useState<EventBill | null>(null);
  const [picking, setPicking] = useState(false);
  // Part 16 PR 3: a bill someone else paid -- 'new' to add one, or the one being looked at.
  const [friendBill, setFriendBill] = useState<OtherBill | 'new' | null>(null);
  const [added, setAdded] = useState<{ id: string; note: string } | null>(null);
  // Kept by key: the sheet shows the trip's latest row for them once the trip is read again after a settle.
  const [settling, setSettling] = useState<EventPerson | null>(null);
  const tone = { success: c.successInk, danger: c.dangerInk, muted: c.mutedInk, ink: c.ink } as const;

  /** gone: an event just deleted. Its own query is left alone: refetched while the screen slides away,
   *  it would flash "This event isn't there any more." */
  const refresh = (gone?: string) => queryClient.invalidateQueries({
    queryKey: ['people', 'events'],
    predicate: gone ? (q) => q.queryKey[2] !== gone : undefined,
  });

  async function write(call: () => Promise<unknown>, after?: () => void, gone?: string) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await call();
      after?.();
      await refresh(gone);
    } catch (err) {
      setFailed(toUserMessage(err, "Couldn't save that. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const e = eventQ.data;
  let content: React.ReactElement;
  if (eventQ.isLoading) {
    content = <SkeletonCard lines={6} />;
  } else if (!e) {
    content = (
      <Card>
        {isGone(eventQ.error) ? (
          <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"This event isn't there any more."}</Text>
        ) : (
          <>
            <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"Couldn't load this event."}</Text>
            <View style={styles.retry}>
              <Button label="Try again" variant="secondary" onPress={() => void eventQ.refetch()} />
            </View>
          </>
        )}
      </Card>
    );
  } else {
    content = loaded(e);
  }

  /** A render function, not a component: a component declared in here would remount, and lose the
   *  edit form's typing, on every render. */
  function loaded(e: TripEvent) {
    const base: EventRequest = { name: e.name, startDate: e.startDate, endDate: e.endDate };
    const otherBills = e.otherBills ?? [];
    // Every payment still in the event, counted or not, and each bill a friend paid: the Events list counts
    // the same way.
    const count = e.bills.length + otherBills.length;
    const header = [dateRange(e.startDate, e.endDate), `${count} ${count === 1 ? 'payment' : 'payments'}`, STATUS_WORD[e.status]]
      .filter(Boolean).join(' · ');
    const to = (status: TripEvent['status']) => () => void write(() => eventsApi.edit(e.id, { ...base, status }));

    return (
      <View style={styles.stack}>
        {editing ? (
          <Card>
            <EventForm initial={base} busy={busy} onCancel={() => setEditing(false)}
              onSave={(req) => void write(() => eventsApi.edit(e.id, req), () => setEditing(false))} />
          </Card>
        ) : (
          <View style={styles.stackS}>
            <Text style={[typography.screenTitle, { color: c.ink }]} accessibilityRole="header">{e.name}</Text>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{header}</Text>
            <View style={styles.tiles}>
              <ActionTile icon="create-outline" label="Edit" disabled={busy} onPress={() => setEditing(true)} />
              {e.status === 'ACTIVE' ? <ActionTile icon="checkmark-done-outline" label="Mark finished" disabled={busy} onPress={to('FINISHED')} /> : null}
              {e.status === 'FINISHED' ? <ActionTile icon="refresh-outline" label="Mark active" disabled={busy} onPress={to('ACTIVE')} /> : null}
              {e.status === 'ARCHIVED'
                ? <ActionTile icon="arrow-undo-outline" label="Unarchive" disabled={busy} onPress={to('ACTIVE')} />
                : <ActionTile icon="archive-outline" label="Archive" disabled={busy} onPress={to('ARCHIVED')} />}
              <ActionTile icon="trash-outline" label="Delete" danger disabled={busy} onPress={() => setDeleting(true)} />
            </View>
          </View>
        )}

        {deleting ? (
          <Card>
            <Text style={[typography.bodyM, { color: c.ink }]}>{`Delete ${e.name}? Its payments and splits stay as they are.`}</Text>
            <View style={[styles.pair, styles.top]}>
              <View style={styles.grow}>
                <Button label="Yes, delete" disabled={busy}
                  onPress={() => void write(() => eventsApi.remove(e.id), () => navigation.goBack(), e.id)} />
              </View>
              <View style={styles.grow}>
                <Button label="Keep it" variant="secondary" disabled={busy} onPress={() => setDeleting(false)} />
              </View>
            </View>
          </Card>
        ) : null}
        {failed ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{failed}</Text> : null}

        <Card>
          <View style={styles.figures}>
            {figureRows(e.figures).map((r) => (
              <View key={r.label} testID={`figure-${r.label}`} style={styles.figure}>
                <Text style={[typography.bodyS, { color: c.mutedInk }]}>{r.label}</Text>
                <Text testID="figure-amount" style={[typography.numberM, { color: c.ink }]}>{fmtCurrency(r.amount)}</Text>
              </View>
            ))}
          </View>
          {e.figures.office ? (
            <View testID="office" style={[styles.office, { borderTopColor: c.border }]}>
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>Office will pay back</Text>
              <Text style={[typography.numberM, { color: c.ink }]}>{fmtCurrency(e.figures.office.total)}</Text>
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>
                {`received ${fmtCurrency(e.figures.office.received)} · waiting ${fmtCurrency(e.figures.office.waiting)}`}
              </Text>
            </View>
          ) : null}
        </Card>

        {e.people.length > 0 ? (
          <Card>
            <Text style={[typography.cardTitle, { color: c.ink }]}>People</Text>
            {e.people.map((p) => {
              const line = personLine(p);
              return (
                <View key={p.personKey} style={styles.personRow}>
                  <Pressable onPress={() => navigation.navigate('Person', { personKey: p.personKey })}
                    accessibilityRole="button"
                    accessibilityLabel={[p.name, p.family ? 'Family' : null, line.text].filter(Boolean).join(', ')}
                    style={[styles.row, styles.grow]}>
                    <View style={styles.grow}>
                      <View style={styles.nameLine}>
                        <Text numberOfLines={1} style={[typography.labelM, styles.shrink, { color: c.ink }]}>{p.name}</Text>
                        {p.family ? <Text style={[typography.labelS, styles.tag, { color: c.mutedInk, borderColor: c.border }]}>Family</Text> : null}
                      </View>
                      <Text style={[typography.bodyS, { color: tone[line.tone] }]}>{line.text}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
                  </Pressable>
                  {/* PR 4: settle with them from here, on their whole balance (R6: while the trip side is open). */}
                  {p.owedToYou > 0 || p.youOwe > 0 ? (
                    <Pressable onPress={() => setSettling(p)} accessibilityRole="button" accessibilityLabel={`Settle with ${p.name}`}
                      style={({ pressed }) => [styles.settle, { borderColor: c.border, backgroundColor: pressed ? c.border : c.primaryLight }]}>
                      <Text style={[typography.labelS, { color: c.ink }]}>Settle</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </Card>
        ) : null}

        <Card>
          <View style={styles.titleLine}>
            <Text style={[typography.cardTitle, styles.grow, { color: c.ink }]}>Payments</Text>
          </View>
          <View style={styles.tiles}>
            <ActionTile icon="people-outline" label="Someone else paid" disabled={busy} onPress={() => setFriendBill('new')} />
            <ActionTile icon="add-circle-outline" label="Add payments" disabled={busy} onPress={() => setPicking(true)} />
          </View>
          {added ? (
            <View style={styles.row}>
              <Text numberOfLines={1} style={[typography.bodyS, styles.grow, { color: c.ink }]}>{`Added ${added.note}.`}</Text>
              <Button label="Undo" variant="link" disabled={busy}
                onPress={() => void write(() => eventsApi.deleteOtherBill(e.id, added.id), () => { setAdded(null); invalidateFinancialData(queryClient); })} />
            </View>
          ) : null}
          {otherBills.map((b) => {
            const sub = [dayMonth(b.date), `Paid by ${b.payerName}`, b.yourPart > 0 ? `your part ${fmtCurrency(b.yourPart)}` : 'not your part'].join(' · ');
            return (
              <View key={b.id} testID={`other-bill-${b.id}`}>
                <Pressable style={[styles.row, styles.billMain]} onPress={() => setFriendBill(b)}
                  accessibilityRole="button" accessibilityLabel={[b.note, sub, fmtCurrency(b.total)].join(', ')}>
                  <View style={styles.grow}>
                    <Text numberOfLines={1} style={[typography.labelM, { color: c.ink }]}>{b.note}</Text>
                    <Text style={[typography.bodyS, { color: c.mutedInk }]}>{sub}</Text>
                  </View>
                  <Text style={[typography.labelM, { color: c.ink }]}>{fmtCurrency(b.total)}</Text>
                </Pressable>
              </View>
            );
          })}
          {e.bills.length === 0 && otherBills.length === 0 ? (
            <Text style={[typography.bodyM, styles.top, { color: c.mutedInk }]}>No payments in this event yet.</Text>
          ) : e.bills.map((b) => {
            const sub = [dayMonth(b.date), b.lent ? 'Lent' : null, b.split ? 'Split' : null, b.reimbursable ? 'Office' : null,
              b.counted && b.split ? `your share ${fmtCurrency(b.yourShare)}` : null].filter(Boolean).join(' · ');
            return (
              <View key={b.txnId} testID={`bill-${b.txnId}`} style={styles.row}>
                <Pressable style={[styles.grow, styles.billMain]} disabled={!b.counted} onPress={() => setSplitting(b)}
                  accessibilityRole="button" accessibilityState={{ disabled: !b.counted }}
                  accessibilityLabel={[b.title, b.counted ? null : b.payingBack ? 'Paying back' : 'Not counted', sub, fmtCurrency(b.amount)].filter(Boolean).join(', ')}>
                  <View style={styles.grow}>
                    <View style={styles.nameLine}>
                      <Text numberOfLines={1} style={[typography.labelM, styles.shrink, { color: b.counted ? c.ink : c.mutedInk }]}>{b.title}</Text>
                      {!b.counted ? (
                        <Text style={[typography.labelS, styles.tag, { color: c.mutedInk, borderColor: c.border }]}>
                          {b.payingBack ? 'Paying back' : 'Not counted'}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={[typography.bodyS, { color: c.mutedInk }]}>{sub}</Text>
                  </View>
                  <Text style={[typography.labelM, b.counted ? { color: c.ink } : { color: c.mutedInk, textDecorationLine: 'line-through' }]}>
                    {fmtCurrency(b.amount)}
                  </Text>
                </Pressable>
                <Pressable onPress={() => void write(() => eventsApi.removeBill(e.id, b.txnId))} disabled={busy}
                  accessibilityRole="button" accessibilityLabel={`Remove ${b.title} from event`} hitSlop={8} style={styles.remove}>
                  <Ionicons name="close" size={18} color={c.mutedInk} />
                </Pressable>
              </View>
            );
          })}
        </Card>
      </View>
    );
  }

  return (
    <GlassScreen style={styles.screen}>
      <ScrollView
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<AppRefreshControl refreshing={eventQ.isRefetching} onRefresh={() => void eventQ.refetch()} tintColor={c.primary} />}
      >
        {content}
      </ScrollView>
      {splitting ? (
        <SplitBillSheet
          transaction={{ id: splitting.txnId, amount: splitting.paymentAmount, date: splitting.date,
            description: splitting.title, merchant: splitting.title }}
          onClose={() => { setSplitting(null); void refresh(); }}
          onLinkIt={() => { setLinking(splitting); setSplitting(null); }}
        />
      ) : null}
      {picking && e ? <EventBillPicker event={e} onClose={() => setPicking(false)} /> : null}
      {settling && e ? (
        <TripSettleSheet
          person={e.people.find((x) => x.personKey === settling.personKey) ?? settling}
          trip={{ name: e.name, billIds: new Set(e.bills.map((b) => b.txnId)), otherBillIds: new Set((e.otherBills ?? []).map((b) => b.id)) }}
          onClose={() => setSettling(null)}
        />
      ) : null}
      {friendBill && e ? (
        <FriendBillSheet eventId={e.id} bill={friendBill === 'new' ? undefined : friendBill}
          onClose={() => setFriendBill(null)}
          onSaved={(trip) => {
            const before = new Set((e.otherBills ?? []).map((b) => b.id));
            const fresh = friendBill === 'new' ? (trip.otherBills ?? []).find((b) => !before.has(b.id)) : undefined;
            setAdded(fresh ? { id: fresh.id, note: fresh.note } : null);
            setFriendBill(null);
            void refresh();
          }} />
      ) : null}
      {linking ? (
        <BillPickerSheet mode="credit"
          bill={{ txnId: linking.txnId, label: linking.title, amount: linking.paymentAmount, date: linking.date, category: null }}
          onClose={() => { setLinking(null); void refresh(); }} />
      ) : null}
    </GlassScreen>
  );
}

/**
 * One of the trip's actions: an icon over a short label in an even row, so the row reads as one set and
 * no label is squeezed against its edge. The shared Button fills its width and has no side padding, which
 * left these packed in a wrapping row with their text touching the border.
 */
function ActionTile({ icon, label, onPress, disabled, danger }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const c = useTheme();
  const tint = danger ? c.dangerInk : c.ink;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [styles.tile, { backgroundColor: pressed ? c.border : c.primaryLight, borderColor: c.border },
        disabled && styles.tileOff]}>
      <Ionicons name={icon} size={20} color={tint} />
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={[typography.labelS, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  stack: { gap: spacing.md },
  stackS: { gap: spacing.xs },
  tiles: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  tile: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 64,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth,
  },
  tileOff: { opacity: 0.5 },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // 44pt minimum touch target (Apple HIG).
  settle: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  pair: { flexDirection: 'row', gap: spacing.sm },
  top: { marginTop: spacing.sm },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  retry: { marginTop: spacing.md, alignSelf: 'flex-start' },
  figures: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md },
  figure: { width: '50%' },
  office: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm },
  billMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  remove: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tag: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.xs, overflow: 'hidden' },
});
