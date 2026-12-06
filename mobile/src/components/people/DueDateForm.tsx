import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../Button';
import { DateField } from '../DateField';
import { fromLocalDateString } from '../../lib/format';
import { latestDueDate } from '../../lib/dueDate';
import { spacing, typography, useTheme } from '../../theme';

/**
 * People Part 13: when a loan is due -- set, changed or removed. Any day from the loan's own to ten
 * years on (the server refuses the rest). In a sheet on the person page and inline in a payment's
 * details (a second native modal over that sheet would freeze iOS).
 */
export function DueDateForm({ borrowed, loanDay, dueDate, today, busy, onCancel, onSave }: {
  /** The user owes it: the question is when they will pay. */
  borrowed: boolean;
  /** The loan's own day (YYYY-MM-DD): the earliest a due date can be. */
  loanDay: string;
  dueDate: string | null;
  today: string;
  busy?: boolean;
  onCancel: () => void;
  onSave: (dueDate: string | null) => void;
}) {
  const c = useTheme();
  const [value, setValue] = useState<string | null>(dueDate);
  const latest = latestDueDate(today);
  const valid = !!value && value >= loanDay && value <= latest;
  return (
    <View style={styles.wrap}>
      <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">
        {borrowed ? 'When will you pay them back?' : 'When will they pay you back?'}
      </Text>
      <DateField
        label="Due date"
        value={value}
        onChange={setValue}
        minimumDate={fromLocalDateString(loanDay)}
        maximumDate={fromLocalDateString(latest)}
      />
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>Fynora asks about it the day after, inside the app only.</Text>
      <Button label="Save" testID="due-save" onPress={() => { if (valid) onSave(value); }}
        disabled={busy || !valid} />
      {dueDate ? (
        <Button label="Remove" testID="due-remove" variant="secondary" onPress={() => onSave(null)} disabled={busy} />
      ) : null}
      <Button label="Cancel" variant="link" onPress={onCancel} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
});
