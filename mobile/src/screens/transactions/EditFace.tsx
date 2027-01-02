import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CategoryOption } from '../../api/endpoints';
import { CategoryTile } from '../../components/CategoryTile';
import { DateField } from '../../components/DateField';
import { FaceBody, SheetButton, TextLink } from '../../components/sheet/SheetParts';
import { TextField } from '../../components/TextField';
import { latestTransactionDay } from '../../lib/format';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { rowTitle } from '../../lib/ledgerRows';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { Part } from './Parts';
import { readDraft, type Draft, type Fields } from './paymentDraft';

const WAYS = [{ type: 'EXPENSE', label: 'Money out' }, { type: 'INCOME', label: 'Money in' }] as const;

export function EditFace({ draft, categories, busy, saving, onType, onCategory, onPerson, onSave }: {
  draft: Draft;
  categories: CategoryOption[] | undefined;
  busy: boolean;
  saving: boolean;
  onType: (typed: Partial<Fields>) => void;
  onCategory: () => void;
  onPerson: () => void;
  onSave: () => void;
}) {
  const c = useTheme();
  const { now, touched, amount, canSave } = readDraft(draft);
  const { personName } = draft.base;
  const category = categories?.find((own) => own.name === now.category);
  return (
    <FaceBody
      foot={<SheetButton main icon="checkmark" label={saving ? 'Saving…' : 'Save'} spoken="Save" disabled={busy || !canSave} busy={saving} onPress={onSave} />}
    >
      <Part>
        <TextField
          label="Amount" value={now.amount} onChangeText={(text) => onType({ amount: text })} keyboardType="decimal-pad" prefix="₹" editable={!busy}
          error={touched('amount') && !amount.ok ? amount.message : null}
        />
        <View style={styles.ways}>
          {WAYS.map(({ type, label }) => {
            const selected = now.type === type;
            return (
              <Pressable
                key={type} disabled={busy} onPress={() => { hapticSelectionIfChanged(now.type, type); onType({ type }); }}
                accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled: busy }}
                style={[styles.way, { backgroundColor: selected ? c.primary : withAlpha(c.ink, 0.07) }]}
              >
                <Text style={[typography.labelM, styles.centred, { color: selected ? c.onPrimary : c.ink }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Part>
      {personName ? (
        <Part>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>Name</Text>
          <Text style={[typography.labelM, { color: c.ink }]}>{personName}</Text>
          <TextLink label="Change it in People" disabled={busy} onPress={onPerson} />
        </Part>
      ) : (
        <TextField
          label="Name" value={now.name} onChangeText={(name) => onType({ name })} editable={!busy}
          placeholder={draft.base.merchant ? undefined : rowTitle(draft.base)}
        />
      )}
      <DateField label="Date" value={now.date} onChange={(date) => onType({ date })} maximumDate={latestTransactionDay()} required />
      <Pressable
        onPress={onCategory} disabled={busy} accessibilityRole="button" accessibilityLabel={`Category, ${now.category ?? 'none'}`} accessibilityState={{ disabled: busy }}
        style={({ pressed }) => [styles.category, { borderColor: c.border, backgroundColor: c.inputBg }, pressed && styles.pressed]}
      >
        <CategoryTile icon={category?.icon ?? 'tag'} color={category?.color ?? 'gray'} size={32} />
        <View style={styles.grow}>
          <Text style={[typography.caption, { color: c.mutedInk }]}>Category</Text>
          <Text style={[typography.labelM, { color: c.ink }]}>{now.category ?? 'Choose a category'}</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
      </Pressable>
      <TextField label="Note" value={now.note} onChangeText={(note) => onType({ note })} multiline editable={!busy} />
      <TextField label="Tags" value={now.tags} onChangeText={(tags) => onType({ tags })} placeholder="e.g. shared, recurring" autoCapitalize="none" editable={!busy} />
      <TextField label="What the bank wrote" value={now.bankText} onChangeText={(bankText) => onType({ bankText })} multiline editable={!busy} />
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>Changing this can change who the payment is matched to.</Text>
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  ways: { flexDirection: 'row', gap: spacing.sm },
  way: { flex: 1, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  centred: { textAlign: 'center' },
  category: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 56, borderWidth: 1, borderRadius: 12, padding: spacing.ms },
  grow: { flex: 1 },
  pressed: { opacity: 0.6 },
});
