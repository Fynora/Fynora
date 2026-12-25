import { Pressable, StyleSheet, Text } from 'react-native';
import { radius, spacing, typography, useTheme } from '../../theme';

/** The one plain button of a finding or a card on Insights. */
export function OutlineButton({ label, spokenLabel, onPress }: { label: string; spokenLabel?: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={spokenLabel} style={[styles.button, { borderColor: c.border }]}>
      <Text style={[typography.labelM, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44, alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm, borderWidth: 1, borderRadius: radius.xl,
  },
});
