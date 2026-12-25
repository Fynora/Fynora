import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { transactionsApi } from '../api/endpoints';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { spacing, useTheme } from '../theme';
import type { CounterpartyAnswerType } from '../types';
import { relationshipLabel, type Relationship } from '../lib/relationships';

const LABEL: Record<string, string> = {
  PERSON: 'Person',
  BUSINESS: 'Business',
  FINANCIAL_INSTITUTION: 'Bank',
  GOVERNMENT: 'Government',
};

const CHOICES: { value: CounterpartyAnswerType; label: string }[] = [
  { value: 'PERSON', label: 'Person' },
  { value: 'BUSINESS', label: 'Business' },
  { value: 'FINANCIAL_INSTITUTION', label: 'Bank' },
  { value: 'GOVERNMENT', label: 'Government' },
];

/**
 * "Paid to" / "Received from" in the transaction sheet, with Change (who-is-this design, section
 * 8.3) -- the web's CounterpartyChange. The choices open inside the sheet, not as a second native
 * modal over it: a stacked native modal closing with its parent leaves iOS touches dead.
 */
export function CounterpartyChangeRow({ transactionId, direction, counterpartyType, setByCustomer, relationship }: {
  transactionId: string;
  direction: 'INCOME' | 'EXPENSE';
  counterpartyType: string;
  setByCustomer: boolean;
  /** Ideas 5: who the person is to the user, shown after Person ("Person · Cook"). */
  relationship?: Relationship | null;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [type, setType] = useState(counterpartyType);
  const [byCustomer, setByCustomerState] = useState(setByCustomer);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: CounterpartyAnswerType | null) {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const result = await transactionsApi.setCounterparty(transactionId, next);
      hapticSuccess();
      setType(result.type ?? next ?? type);
      setByCustomerState(next !== null);
      setMessage(next
        ? (result.remembered && result.changed > 1 ? `Changed for ${result.changed} payments to this person or business.` : 'Changed for this payment only.')
        : (result.changed > 1 ? `Back to Fynora's own choice for ${result.changed} payments.` : "Back to Fynora's own choice."));
      setOpen(false);
      invalidateFinancialData(queryClient);
    } catch {
      hapticError();
      setError("We couldn't save that. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const chip = (label: string, onPress: () => void, dashed = false) => (
    <Pressable key={label} onPress={onPress} disabled={saving} accessibilityRole="button" accessibilityLabel={label}
      style={[styles.chip, { borderColor: c.border }, dashed && styles.dashed, saving && styles.dimmed]}>
      <Text style={[styles.chipText, { color: dashed ? c.mutedInk : c.ink }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View>
      <View style={styles.row} testID="counterparty-row">
        <Text style={[styles.label, { color: c.muted }]}>{direction === 'INCOME' ? 'Received from' : 'Paid to'}</Text>
        <View style={styles.valueBox} testID="counterparty-value">
          <Text style={[styles.value, { color: c.ink }]}>{/* A tag shows while the payee reads as a person: a payment said to be theirs has bank details that
              name no one (UNKNOWN), and Change to Business takes the tag away. */}
            {relationship && (type === 'PERSON' || type === 'UNKNOWN')
              ? `Person · ${relationshipLabel(relationship)}`
              : (LABEL[type] ?? 'Not known')}</Text>
          {byCustomer ? <Text style={[styles.note, { color: c.mutedInk }]}>You said</Text> : null}
          <Pressable onPress={() => setOpen((v) => !v)} disabled={saving} accessibilityRole="button"
            accessibilityLabel="Change who this is" accessibilityState={{ expanded: open, disabled: saving }}
            hitSlop={8}>
            <Text style={[styles.change, { color: c.primary }]}>Change</Text>
          </Pressable>
        </View>
      </View>
      {open ? (
        <View style={styles.chips}>
          {CHOICES.map((o) => chip(o.label, () => void choose(o.value)))}
          {byCustomer ? chip("Use Fynora's choice", () => void choose(null), true) : null}
        </View>
      ) : null}
      {message ? <Text style={[styles.note, { color: c.mutedInk }]} accessibilityLiveRegion="polite">{message}</Text> : null}
      {error ? <Text style={[styles.note, { color: c.dangerInk }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Both wrap: at large text the value and Change need a line of their own.
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  label: { fontSize: 13 },
  valueBox: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  value: { fontSize: 13, fontWeight: '600' },
  note: { fontSize: 12, marginTop: 2 },
  change: { fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.xs, marginBottom: spacing.xs },
  // At least 44pt tall, like QuickSortPanel's chips.
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 44, justifyContent: 'center' },
  chipText: { fontSize: 14, fontWeight: '600' },
  dashed: { borderStyle: 'dashed' },
  dimmed: { opacity: 0.5 },
});
