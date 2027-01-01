import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { notesApi, type PaidWith, type QuickNote } from '../../api/endpoints';
import { AppAlert } from '../../lib/appAlert';
import { fromLocalDateString } from '../../lib/format';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { noteWordsFit, readNoteAmount, todayForNote } from '../../lib/quickNote';
import { useKeyboardVisible } from '../../lib/useKeyboardVisible';
import { radius, spacing, typography, useTheme } from '../../theme';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { DateField } from '../DateField';
import { GlassSurface } from '../GlassSurface';
import { TextInput } from '../TextInput';
import { noteRefusal } from './noteRefusal';
import { PaidWithChoice } from './PaidWithChoice';
import { NOTES_QUERY_KEY } from './useQuickNotes';

/** How far back the server takes a new date for a note. */
const DAYS_BACK = 366;

/**
 * One note, to change or to remove: its amount, its words, the day it is about and how it was paid.
 *
 * Mount it only while it is open, one note at a time (`key` it by the note): what is typed then lives and
 * ends with one opening. It asks "Remove this note?" through the app's own alert, which is drawn inside
 * this sheet, so no second sheet is ever opened over it.
 */
export function NoteEditSheet({ note, onClose }: { note: QuickNote; onClose: () => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const keyboardUp = useKeyboardVisible();
  const [amountText, setAmountText] = useState(String(note.amount));
  const [words, setWords] = useState(note.words);
  const [noteDate, setNoteDate] = useState(note.noteDate);
  const [paidWith, setPaidWith] = useState<PaidWith>(note.paidWith);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A second press can arrive before the screen has drawn the first.
  const working = useRef(false);

  const amount = readNoteAmount(amountText);
  const wordsFit = noteWordsFit(words);
  const canSave = amount !== null && wordsFit && !busy;

  // The server takes a new date from 366 days back to today. A note keeps the day it already has, however
  // old, so that day is offered too.
  const today = fromLocalDateString(todayForNote());
  const yearBack = new Date(today.getFullYear(), today.getMonth(), today.getDate() - DAYS_BACK);
  const own = fromLocalDateString(note.noteDate);
  const earliest = own < yearBack ? own : yearBack;

  const close = () => { if (!working.current) onClose(); };

  /** Runs one change at a time, and reports what the server said if it refused. */
  async function run(what: 'change' | 'remove', work: () => Promise<void>, notDone: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setFailed(null);
    const startedAt = requestStartedAt();
    try {
      await work();
      void client.invalidateQueries({ queryKey: NOTES_QUERY_KEY });
      working.current = false;
      onClose();
    } catch (err) {
      reportTransportFailure(err, `quick-note:${what}`, startedAt);
      const refused = noteRefusal(err);
      // The note, or quick notes altogether, are gone from the server: what the phone holds is out of date.
      if (refused?.status === 404) {
        void client.invalidateQueries({ queryKey: ['entitlements'] });
        void client.invalidateQueries({ queryKey: NOTES_QUERY_KEY });
      }
      setFailed(refused?.reason ? `${notDone} ${refused.reason}` : `${notDone} Try again.`);
      working.current = false;
      setBusy(false);
    }
  }

  function save() {
    if (amount === null || !wordsFit) return;
    const kept = words.trim();
    const same = amount === note.amount && kept === note.words && noteDate === note.noteDate && paidWith === note.paidWith;
    if (same) {
      close();
      return;
    }
    void run('change', async () => { await notesApi.update(note.id, { amount, words: kept, paidWith, noteDate }); }, 'Not saved.');
  }

  function remove() {
    if (working.current) return;
    AppAlert.alert('Remove this note?', 'This cannot be undone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void run('remove', () => notesApi.remove(note.id).catch((err: unknown) => {
          // The server no longer has it, which is what was asked for.
          if (noteRefusal(err)?.status !== 404) throw err;
        }), 'Not removed.'),
      },
    ]);
  }

  return (
    // No way out while a change is on its way: it would land after the person saw themselves cancel it.
    <AppModal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        {/* The room for the phone's clock belongs to the dimmed page: as a gap over the sheet it left a band
            of the page with no dimming. */}
        <Pressable style={[styles.backdrop, { minHeight: insets.top }]} onPress={close} accessibilityRole="button" accessibilityLabel="Close" />
        {/* The room for the phone's own edge is under the keyboard while that is up. */}
        <GlassSurface testID="note-sheet" style={[styles.sheet, { paddingBottom: (keyboardUp ? 0 : insets.bottom) + spacing.md }]}>
          <View style={[styles.handle, { backgroundColor: c.border }]} />
          {/* It scrolls because at the largest text size the form is taller than the room above the keyboard. */}
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" bounces={false}>
            <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>Change note</Text>

            <View style={styles.field}>
              <Text style={[typography.labelS, { color: c.mutedInk }]}>Amount</Text>
              <View style={[styles.inputRow, { backgroundColor: c.inputBg, borderColor: amountText.trim() && amount === null ? c.danger : c.border }]}>
                <Text style={[typography.labelM, styles.rupee, { color: c.mutedInk }]}>₹</Text>
                <TextInput
                  value={amountText}
                  onChangeText={setAmountText}
                  // decimal-pad, not numeric: numeric shows a phone keypad on iOS with letters this box never takes.
                  keyboardType="decimal-pad"
                  editable={!busy}
                  placeholder="0"
                  placeholderTextColor={c.mutedInk}
                  style={[typography.labelM, styles.input, { color: c.ink }]}
                  accessibilityLabel="Amount in rupees"
                />
              </View>
              {amountText.trim() && amount === null ? (
                <Text style={[typography.bodyS, { color: c.dangerInk }]}>Enter an amount above 0, with at most two decimals.</Text>
              ) : null}
            </View>

            <View style={styles.field}>
              <Text style={[typography.labelS, { color: c.mutedInk }]}>Words</Text>
              <View style={[styles.inputRow, { backgroundColor: c.inputBg, borderColor: wordsFit ? c.border : c.danger }]}>
                <TextInput
                  value={words}
                  onChangeText={setWords}
                  editable={!busy}
                  placeholder="No words"
                  placeholderTextColor={c.mutedInk}
                  autoCorrect={false}
                  returnKeyType="done"
                  style={[typography.labelM, styles.input, { color: c.ink }]}
                  accessibilityLabel="Words"
                />
              </View>
              {wordsFit ? null : <Text style={[typography.bodyS, { color: c.dangerInk }]}>Use 140 characters or fewer.</Text>}
            </View>

            <DateField label="Date" value={noteDate} required onChange={(next) => { if (next) setNoteDate(next); }} minimumDate={earliest} maximumDate={today} />

            <PaidWithChoice value={paidWith} onChange={setPaidWith} disabled={busy} />

            {failed ? <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.dangerInk }]}>{failed}</Text> : null}

            <Button label="Save changes" onPress={save} disabled={!canSave} loading={busy} />
            <Button label="Remove note" variant="secondary" onPress={remove} disabled={busy} />
            <Text style={[typography.bodyS, styles.foot, { color: c.mutedInk }]}>A note, not a payment. Your totals do not change.</Text>
          </ScrollView>
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { flexShrink: 1, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.md, gap: spacing.ms },
  handle: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3 },
  // Hugs its content until the content no longer fits; a ScrollView grows to fill by default.
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: spacing.ms },
  field: { gap: spacing.xs },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.ms, minHeight: 48 },
  rupee: { marginRight: spacing.xs },
  input: { flex: 1, paddingVertical: spacing.ms },
  foot: { textAlign: 'center' },
});
