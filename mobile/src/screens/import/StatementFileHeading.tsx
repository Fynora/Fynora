import type { Ref } from 'react';
import { StyleSheet, Text, View, type TextInstance } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, spacing, useTheme } from '../../theme';
import { dark } from '../../theme/palette';

/**
 * What is happening to a statement and which file it is, at the top of the Import screen while a file
 * waits or uploads. `note` says what this file took the place of, if anything.
 */
export function StatementFileHeading({ title, fileName, note, titleRef }: {
  title: string;
  fileName: string;
  note?: string | null;
  titleRef?: Ref<TextInstance>;
}) {
  const c = useTheme();
  return (
    <View style={styles.wrap}>
      <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>{title}</Text>
      <View style={[styles.file, { backgroundColor: c === dark ? c.bg : c.primaryLight }]}>
        <Ionicons name="document-text-outline" size={24} color={c.ink} />
        <Text style={[styles.name, { color: c.ink }]}>{fileName}</Text>
      </View>
      {note ? <Text testID="arrival-note" style={[styles.note, { color: c.warningInk }]}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.ms },
  title: { fontSize: 17, lineHeight: 22, fontWeight: '700' },
  file: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, padding: spacing.ms, borderRadius: radius.md },
  name: { flex: 1, fontSize: 14, lineHeight: 19, fontWeight: '600' },
  note: { fontSize: 13, lineHeight: 19 },
});
