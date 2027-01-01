import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { noteAmountLabel, notesTotalLine } from '../../lib/quickNote';
import { radius, spacing, typography, useTheme } from '../../theme';
import { Card } from '../Card';
import { useNotes, useOpenQuickNote, useQuickNotesOn } from './useQuickNotes';

/**
 * "Your notes" on Home: what the quick notes add up to, and the way to the list and to a new note.
 *
 * A note is not a payment. This is the only place on Home that shows a sum of notes; it says so in its
 * own words, has a dashed edge where everything proven has a solid one, and sits outside every block that
 * works out or shows a proven total. The dashed edge is a frame of its own inside the card: on an iPhone the
 * card is a glass panel of the phone's, which draws no dashed border (seen on a simulator). Nothing is drawn while quick notes are off, while the notes are not
 * known, or when there are none.
 */
export function NotesCard() {
  const c = useTheme();
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const write = useOpenQuickNote();
  const { on } = useQuickNotesOn();
  const { data } = useNotes(on);
  if (!on || !data || data.count <= 0) return null;

  const total = noteAmountLabel(data.total);
  const line = notesTotalLine(data.count);
  return (
    <Card testID="notes-card" style={styles.card}>
      <View testID="notes-card-edge" style={[styles.edge, { borderColor: c.mutedInk }]}>
        <Pressable
          onPress={() => navigation.navigate('More', { screen: 'Notes', initial: false })}
          style={styles.open}
          accessibilityRole="button"
          accessibilityLabel={`Your notes, ${total} ${line}`}
        >
          <Text style={[typography.labelM, { color: c.mutedInk }]}>Your notes</Text>
          {/* Plain ink: a note is not an expense in any total, so it does not take the colour of one. */}
          <Text style={[typography.numberL, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit>{total}</Text>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{line}</Text>
        </Pressable>
        <Pressable onPress={write} style={[styles.write, { backgroundColor: c.primary }]} accessibilityRole="button" accessibilityLabel="Write a note">
          <Ionicons name="add" size={24} color={c.onPrimary} />
        </Pressable>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md, padding: spacing.sm },
  edge: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.ms, padding: spacing.ms,
    borderWidth: 1, borderStyle: 'dashed', borderRadius: radius.md,
  },
  open: { flex: 1, gap: spacing.xs, minHeight: 44, justifyContent: 'center' },
  write: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
