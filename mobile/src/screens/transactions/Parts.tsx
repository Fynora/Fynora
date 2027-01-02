import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';

/** One part of a payment's sheet, on a faint pane. */
export function Part({ title, testID, children }: { title?: string; testID?: string; children: ReactNode }) {
  const c = useTheme();
  return (
    <View testID={testID} style={[styles.part, { backgroundColor: withAlpha(c.ink, 0.045) }]}>
      {title ? <Text accessibilityRole="header" style={[typography.labelM, { color: c.mutedInk }]}>{title}</Text> : null}
      {children}
    </View>
  );
}

/** The reasons under a line, one to a line. */
export function Evidence({ lines }: { lines: string[] }) {
  const c = useTheme();
  return lines.map((line, i) => (
    <View key={i} style={styles.evidence}>
      <View style={[styles.dot, { backgroundColor: c.mutedInk }]} />
      <Text style={[typography.bodyS, styles.words, { color: c.mutedInk }]}>{line}</Text>
    </View>
  ));
}

const styles = StyleSheet.create({
  part: { borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  evidence: { flexDirection: 'row', gap: spacing.sm },
  dot: { width: 4, height: 4, borderRadius: 2, marginTop: 8 },
  words: { flex: 1 },
});
