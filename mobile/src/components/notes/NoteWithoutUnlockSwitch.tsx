import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppSwitch } from '../AppSwitch';
import { isOn, knownChoice, setOn, watchChoice } from '../../lib/noteWithoutUnlock';
import { spacing, useTheme } from '../../theme';

/** Whether "Write notes without unlocking" is on, as far as the app knows. Not known counts as off. */
export function useNoteWithoutUnlockOn(): boolean {
  return useSyncExternalStore(watchChoice, knownChoice) === true;
}

/**
 * "Write notes without unlocking": the person's own switch for the box that the quick-note link opens
 * in front of the app lock (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md). Off until
 * they turn it on. The same switch is shown in Settings > Security and on the page about Back Tap, and
 * both show the same thing: the choice is kept in one place (lib/noteWithoutUnlock).
 *
 * The words under it say what turning it on gives away, before it is turned on: nothing can be read
 * in the box, and anyone holding the phone unlocked could add a note.
 */
export function NoteWithoutUnlockSwitch() {
  const c = useTheme();
  const on = useNoteWithoutUnlockOn();
  // While the phone is keeping a change, the switch shows what was asked for, so it does not jump back.
  const [asked, setAsked] = useState<boolean | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // Read as the switch is shown. A read the phone cannot answer leaves it off.
  useEffect(() => {
    void isOn();
  }, []);

  async function change(next: boolean) {
    if (asked !== null) return;
    setFailed(null);
    setAsked(next);
    const now = await setOn(next);
    setAsked(null);
    // The phone has the last word: the switch shows what it kept, and says so when that is not what was asked.
    if (now !== next) setFailed(next ? 'Not turned on. Try again.' : 'Not turned off. Try again.');
  }

  const shown = asked ?? on;
  return (
    <View>
      <View style={styles.row}>
        <View style={styles.main}>
          <Text style={[styles.title, { color: c.ink }]}>Write notes without unlocking</Text>
          <Text style={[styles.meta, { color: c.mutedInk }]}>
            The Quick note link opens a box for writing a note. Nothing saved in Fynora can be seen there. Anyone holding your unlocked phone could add a note.
          </Text>
        </View>
        <AppSwitch
          value={shown}
          onValueChange={(next) => void change(next)}
          disabled={asked !== null}
          trackColor={{ true: c.primary, false: c.border }}
          // The same thumb as the Face ID switch beside it: visible on either track in dark mode.
          thumbColor={shown ? c.onPrimary : undefined}
          accessibilityLabel="Write notes without unlocking"
          accessibilityHint="Lets the Quick note link open a box for writing a note before Fynora is unlocked"
        />
      </View>
      {failed ? <Text accessibilityRole="alert" style={[styles.failed, { color: c.dangerInk }]}>{failed}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  main: { flex: 1, marginRight: spacing.sm },
  title: { fontSize: 14, fontWeight: '600' },
  meta: { fontSize: 12, marginTop: 2 },
  failed: { fontSize: 12, marginTop: spacing.xs, marginBottom: spacing.sm },
});
