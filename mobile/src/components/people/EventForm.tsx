import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { EventRequest } from '../../api/endpoints';
import { Button } from '../Button';
import { DateField } from '../DateField';
import { TextInput } from '../TextInput';
import { radius, spacing, typography, useTheme } from '../../theme';

/** The server's limit on an event's name (EventService.MAX_NAME). */
export const MAX_EVENT_NAME = 60;

/**
 * An event's name and optional dates (people spec Part 16). Dates only pre-filter the payment
 * picker; a payment outside them can still be added. Mirrors the web's EventForm.
 */
export function EventForm({ initial, busy, onSave, onCancel }: {
  initial?: EventRequest;
  busy: boolean;
  onSave: (req: EventRequest) => void;
  onCancel: () => void;
}) {
  const c = useTheme();
  const [name, setName] = useState(initial?.name ?? '');
  const [start, setStart] = useState<string | null>(initial?.startDate ?? null);
  const [end, setEnd] = useState<string | null>(initial?.endDate ?? null);
  const backwards = start !== null && end !== null && end < start;
  const canSave = !busy && name.trim() !== '' && !backwards;

  return (
    <View style={styles.form}>
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={MAX_EVENT_NAME}
        editable={!busy}
        placeholder="Goa trip"
        placeholderTextColor={c.mutedInk}
        accessibilityLabel="Event name"
        style={[typography.bodyM, styles.input, { color: c.ink, borderColor: c.border, backgroundColor: c.inputBg }]}
      />
      <DateField label="Starts" value={start} onChange={setStart} />
      <DateField label="Ends" value={end} onChange={setEnd} />
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>Dates are optional. Payments outside them can still be added.</Text>
      {backwards ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>Choose an end date on or after the start date.</Text>
      ) : null}
      <View style={styles.buttons}>
        <Button label="Save" disabled={!canSave} loading={busy}
          onPress={() => onSave({ name: name.trim(), startDate: start, endDate: end })} />
        <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.md, minHeight: 44 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
