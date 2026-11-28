import { Pressable, StyleSheet, Text, View } from 'react-native';
import { spacing, useTheme } from '../theme';
import type { CounterpartyWho } from '../types';

const OPTIONS: { value: CounterpartyWho | null; label: string }[] = [
  { value: 'PERSON', label: 'Person' },
  { value: 'BUSINESS', label: 'Shop' },
  { value: 'FINANCIAL_INSTITUTION', label: 'Bank' },
  { value: null, label: 'Not sure' },
];

/**
 * "Who is this?" (who-is-this design, section 8.1), the same answers as the web's WhoStep: asked
 * before what a payment was for when nothing says who the payee is. Government is only offered from
 * Change on the transaction.
 *
 * @param value undefined until the customer picks; null once they pick Not sure
 */
export function WhoStep({ value, onPick, disabled = false }: {
  value: CounterpartyWho | null | undefined;
  onPick: (who: CounterpartyWho | null) => void;
  disabled?: boolean;
}) {
  const c = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Who is this?">
      <Text style={[styles.label, { color: c.ink }]}>Who is this?</Text>
      <View style={styles.chips}>
        {OPTIONS.map((o) => {
          const selected = value !== undefined && value === o.value;
          return (
            <Pressable
              key={o.label}
              onPress={() => onPick(o.value)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={o.label}
              accessibilityState={{ selected, disabled }}
              style={[styles.chip, { borderColor: selected ? c.primary : c.border }, selected && { borderWidth: 2 },
                disabled && styles.dimmed]}
            >
              <Text style={[styles.chipText, { color: c.ink }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, marginTop: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.sm },
  // At least 44pt tall, like QuickSortPanel's chips.
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 44, justifyContent: 'center' },
  chipText: { fontSize: 14, fontWeight: '600' },
  dimmed: { opacity: 0.5 },
});
