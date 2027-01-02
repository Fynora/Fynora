import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { transactionsApi } from '../../api/endpoints';
import { GlassSurface } from '../../components/GlassSurface';
import { SHEET_CLOSE_MS } from '../../components/sheet/FaceSheet';
import { IconButton, TextLink } from '../../components/sheet/SheetParts';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { useScreenReaderOn } from '../../lib/useScreenReaderOn';
import { radius, spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';

/** What was just done to a payment. `undo` is that payment, when its category can be put back. `about` is the one
 *  whose open sheet may show this: over another payment's, the words would be read as being about that one. */
export interface Change { text: string; undo?: string; about?: string }

export const NOTE_MS = 10_000;

/** Already read out. One shown in the sheet is shown on the screen when the sheet closes. */
const read = new WeakSet<Change>();

interface Props { change: Change; onUndone: (latest: Transaction) => void; onClose: () => void }

/** A line that says what changed, for ten seconds, with Undo where that can be done. */
export function ChangeNote(props: Props) {
  // Each change is a new note, even in the words of the one before.
  const [now, setNow] = useState({ change: props.change, count: 0 });
  if (now.change !== props.change) setNow({ change: props.change, count: now.count + 1 });
  return <Note key={now.count} {...props} />;
}

function Note({ change, onUndone, onClose }: Props) {
  const c = useTheme();
  const reading = useScreenReaderOn();
  const [said, setSaid] = useState<{ text: string; canUndo: boolean }>({ text: change.text, canUndo: !!change.undo });
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    if (busy || reading) return undefined;
    const timer = setTimeout(() => close.current(), NOTE_MS);
    return () => clearTimeout(timer);
  }, [busy, reading, said]);

  useEffect(() => {
    if (said.text === change.text && read.has(change)) return undefined;
    // VoiceOver drops what is said while the sheet slides away.
    const timer = setTimeout(() => {
      read.add(change);
      AccessibilityInfo.announceForAccessibility(said.text);
    }, SHEET_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [said, change]);

  async function undo(id: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const startedAt = requestStartedAt();
    try {
      const latest = await transactionsApi.undoCategory(id);
      hapticSuccess();
      setSaid({ text: 'Undone.', canUndo: false });
      onUndone(latest);
    } catch (e) {
      hapticError();
      reportTransportFailure(e, 'ledger:undo-category', startedAt);
      const over = (e as { response?: { status?: number } }).response?.status === 409;
      setSaid(over ? { text: "This change can't be undone any more.", canUndo: false } : { text: "Couldn't undo that. Try again.", canUndo: true });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <GlassSurface testID="change-note" style={styles.note}>
      <Text style={[typography.bodyM, styles.words, { color: c.ink }]}>{said.text}</Text>
      <View style={styles.buttons}>
        {said.canUndo && change.undo ? <TextLink label="Undo" disabled={busy} onPress={() => void undo(change.undo!)} /> : null}
        <IconButton icon="close" label="Close this message" onPress={onClose} />
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', borderRadius: radius.lg, paddingLeft: spacing.md, paddingVertical: spacing.xs },
  words: { flex: 1, minWidth: 160, paddingVertical: spacing.sm },
  buttons: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' },
});
