import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PaidWith } from '../../api/endpoints';
import { paidWithLabel } from '../../lib/quickNote';
import { radius, spacing, typography, useTheme } from '../../theme';

const CHOICES: readonly PaidWith[] = ['BANK', 'CASH'];

/** How a note was paid: "Bank or card" or "Cash", one of the two always chosen. */
export function PaidWithChoice({ value, onChange, disabled = false }: {
  value: PaidWith; onChange: (next: PaidWith) => void; disabled?: boolean;
}) {
  const c = useTheme();
  return (
    <View style={[styles.choices, { backgroundColor: c.border }]} accessibilityRole="radiogroup" accessibilityLabel="Paid with">
      {CHOICES.map((choice) => {
        const chosen = value === choice;
        const label = paidWithLabel(choice);
        return (
          <Pressable
            key={choice}
            onPress={() => onChange(choice)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen }}
            accessibilityLabel={label}
            style={[styles.choice, chosen ? { backgroundColor: c.inputBg } : null]}
          >
            <Text style={[typography.labelM, styles.label, { color: chosen ? c.ink : c.mutedInk }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', padding: spacing.xs, borderRadius: radius.xl },
  choice: { flex: 1, minHeight: 44, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  label: { fontSize: 15, textAlign: 'center' },
});
