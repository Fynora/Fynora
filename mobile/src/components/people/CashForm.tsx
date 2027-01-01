import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { exactRupees, readShareAmount } from '../../lib/shareAmount';
import { radius, spacing, typography, useTheme } from '../../theme';
import { Button } from '../Button';
import { TextInput } from '../TextInput';

/**
 * How much of an open balance was paid in cash. The field starts empty: filled in with the whole
 * balance, one tap would clear a debt that was only partly paid. All of it is its own button.
 * `owed` is signed as owedToUser is: below zero, the user owes them. The web has the same form in
 * frontend/src/components/people/CashForm.tsx.
 */
export function CashForm({ label, owed, busy, onSave, onCancel }: {
  label: string;
  owed: number;
  busy: boolean;
  onSave: (amount: number) => void;
  onCancel: () => void;
}) {
  const c = useTheme();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const open = Math.abs(owed);
  const question = owed > 0 ? `How much did ${label} give you in cash?` : `How much did you give ${label} in cash?`;

  const save = () => {
    if (busy) return;
    const read = readShareAmount(text, open);
    if (read.ok) onSave(read.amount);
    else setProblem(read.message.startsWith('At most') ? `Only ${exactRupees(open)} is owed.` : read.message);
  };

  return (
    <View style={styles.form}>
      <Text style={[typography.labelM, { color: c.ink }]}>{question}</Text>
      <TextInput
        accessibilityLabel={question}
        autoFocus
        keyboardType="decimal-pad"
        value={text}
        editable={!busy}
        onChangeText={(t) => { setText(t); setProblem(null); }}
        onSubmitEditing={save}
        style={[styles.input, { backgroundColor: c.inputBg, borderColor: problem ? c.danger : c.border, color: c.ink }]}
      />
      {problem ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{problem}</Text>
      ) : (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>The rest stays open. The oldest is paid off first.</Text>
      )}
      <Button label="Save" onPress={save} disabled={busy || !text.trim()} />
      <Button label={`All ${exactRupees(open)}`} variant="secondary" onPress={() => onSave(open)} disabled={busy} />
      <Button label="Cancel" variant="link" onPress={onCancel} disabled={busy} />
    </View>
  );
}

/** What to say once it is saved: all of it, or how much. */
export function cashSaved(amount: number, owed: number): string {
  return Math.round(amount * 100) === Math.round(Math.abs(owed) * 100) ? 'Settled in cash.' : `${exactRupees(amount)} saved as cash.`;
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm, marginTop: spacing.sm },
  input: { minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm },
});
