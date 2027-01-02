import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { eventsApi, type EventRef, type EventRequest } from '../../api/endpoints';
import { Button } from '../Button';
import { useStacked } from '../sheet/SheetParts';
import { EventForm } from './EventForm';
import { toUserMessage } from '../../lib/apiError';
import { isTaken } from '../../lib/events';
import { radius, spacing, typography, useTheme } from '../../theme';

/** What to ask before a move: from a known event, or one the server says the payment is in. */
interface Move { to: { id: string; name: string }; from: string | null }

/**
 * Which event a payment is in, drawn inside the sheet it sits in, never a modal of its own (stacked
 * native modals freeze iOS). Each answer saves at once, without waiting for the split's Save. Moving
 * a payment out of another event always asks first. Mirrors the web's EventChooser.
 *
 * onOpen: open the trip. Left out inside a sheet that cannot hand navigation to its host (the Split
 * sheet): there the event's name is plain text.
 */
export function EventChooser({ billId, onOpen }: { billId: string; onOpen?: (eventId: string) => void }) {
  const c = useTheme();
  const stacked = useStacked();
  const queryClient = useQueryClient();
  const currentQ = useQuery({ queryKey: ['people', 'events', 'of-bill', billId], queryFn: () => eventsApi.ofBill(billId) });
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<Move | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const listQ = useQuery({ queryKey: ['people', 'events'], queryFn: () => eventsApi.list(), enabled: open });
  const current: EventRef | null = currentQ.data ?? null;

  async function write(call: () => Promise<unknown>, onTaken?: () => void) {
    setBusy(true);
    setFailed(null);
    try {
      await call();
      setOpen(false);
      setAdding(false);
      setAsking(null);
      await queryClient.invalidateQueries({ queryKey: ['people', 'events'] });
    } catch (err) {
      if (onTaken && isTaken(err)) onTaken();
      else setFailed(toUserMessage(err, "We couldn't save that. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  const put = (to: { id: string; name: string }) => {
    if (current?.id === to.id) { setOpen(false); return; }
    if (current) { setAsking({ to, from: current.name }); return; }
    void write(() => eventsApi.addBills(to.id, [billId], false), () => setAsking({ to, from: null }));
  };

  async function createAndAdd(req: EventRequest) {
    setBusy(true);
    setFailed(null);
    try {
      const made = await eventsApi.create(req);
      const to = { id: made.id, name: made.name ?? req.name };
      setBusy(false);
      // A payment already in an event is moved only after asking, as from the list.
      if (current) setAsking({ to, from: current.name });
      else await write(() => eventsApi.addBills(to.id, [billId], false), () => setAsking({ to, from: null }));
    } catch (err) {
      setFailed(toUserMessage(err, "We couldn't save the event. Please try again."));
      setBusy(false);
    }
  }

  if (currentQ.isLoading) return null;
  const active = (listQ.data ?? []).filter((e) => e.status === 'ACTIVE');
  const linkStyle = [typography.labelM, { color: c.primary }];

  return (
    <View style={[styles.box, { borderColor: c.border }]}>
      <View testID="event-line" style={stacked ? styles.stack : styles.line}>
        <View style={[styles.now, !stacked && styles.words]}>
          <Ionicons name="calendar-outline" size={16} color={c.mutedInk} />
          {current && onOpen ? (
            <Pressable style={styles.words} onPress={() => onOpen(current.id)} accessibilityRole="button" accessibilityLabel={`In ${current.name}`}>
              <Text style={[typography.labelM, { color: c.primary }]}>{`In ${current.name}`}</Text>
            </Pressable>
          ) : (
            <Text style={[typography.labelM, styles.words, { color: current ? c.ink : c.mutedInk }]}>
              {/* Not knowing is not the same as "Not in an event", and offering to add could move it unasked. */}
              {current ? `In ${current.name}` : currentQ.isError ? "We couldn't check which event this is in." : 'Not in an event'}
            </Text>
          )}
        </View>
        {!open && !currentQ.isError ? (
          <Pressable onPress={() => setOpen(true)} disabled={busy} hitSlop={8}
            accessibilityRole="button" accessibilityState={{ disabled: busy }}>
            <Text style={linkStyle}>{current ? 'Change' : 'Add to event'}</Text>
          </Pressable>
        ) : null}
      </View>

      {open && !adding ? (
        <View style={styles.list}>
          {listQ.isLoading ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Loading events…</Text> : null}
          {active.map((e) => (
            <Pressable key={e.id} onPress={() => put(e)} disabled={busy} accessibilityRole="button" accessibilityLabel={e.name}
              style={[styles.option, { borderColor: e.id === current?.id ? c.primary : c.border }]}>
              <Text numberOfLines={1} style={[typography.bodyM, { color: c.ink }]}>{e.name}</Text>
            </Pressable>
          ))}
          <View style={styles.links}>
            <Pressable onPress={() => setAdding(true)} disabled={busy} hitSlop={8} accessibilityRole="button">
              <Text style={linkStyle}>New event</Text>
            </Pressable>
            {current ? (
              <Pressable onPress={() => void write(() => eventsApi.removeBill(current.id, billId))} disabled={busy} hitSlop={8} accessibilityRole="button">
                <Text style={linkStyle}>Not in an event</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => setOpen(false)} disabled={busy} hitSlop={8} accessibilityRole="button">
              <Text style={linkStyle}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {open && adding ? <EventForm busy={busy} onSave={(req) => void createAndAdd(req)} onCancel={() => setAdding(false)} /> : null}

      {asking ? (
        <View style={styles.ask}>
          <Text style={[typography.bodyS, { color: c.ink }]}>
            {asking.from ? `Move it from ${asking.from} to ${asking.to.name}?`
              : `This payment is in another event. Move it to ${asking.to.name}?`}
          </Text>
          <View style={styles.links}>
            <Button label="Move" disabled={busy} onPress={() => void write(() => eventsApi.addBills(asking.to.id, [billId], true))} />
            <Button label="Keep it" variant="secondary" disabled={busy} onPress={() => setAsking(null)} />
          </View>
        </View>
      ) : null}
      {failed ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{failed}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 32 },
  stack: { flexDirection: 'column', gap: spacing.sm },
  now: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  words: { flex: 1 },
  list: { gap: spacing.xs },
  option: { borderWidth: 1, borderRadius: radius.md, minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md, paddingTop: spacing.xs },
  ask: { gap: spacing.sm },
});
