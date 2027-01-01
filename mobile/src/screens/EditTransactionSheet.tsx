import { useState } from 'react';
import {
  KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View
} from 'react-native';
import { AppModal } from '../components/AppModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../components/Button';
import { CategoryPickerModal } from '../components/CategoryPickerModal';
import { DateField } from '../components/DateField';
import { TextField } from '../components/TextField';
import { CONFLICT, TXN_CHANGED_SINCE } from '../api/errorCodes';
import { transactionsApi, type CategoryOption, type CategoryScope, type UpdateTransactionPayload } from '../api/endpoints';
import { hapticError, hapticSelectionIfChanged, hapticSuccess } from '../lib/haptics';
import { refusalCode } from '../lib/accountForm';
import { askCategoryScope } from '../lib/askCategoryScope';
import { toUserMessage } from '../lib/apiError';
import { reportTransportFailure, requestStartedAt } from '../lib/monitoring';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { latestTransactionDay } from '../lib/format';
import { readPayment } from '../lib/readPayment';
import { useSingleFlight } from '../lib/useSingleFlight';
import { radius, spacing, useTheme } from '../theme';
import type { Transaction } from '../types';
import { GlassSurface } from '../components/GlassSurface';

interface Fields {
  date: string | null;
  description: string;
  merchant: string;
  amount: string;
  type: 'INCOME' | 'EXPENSE';
  category: string | null;
  notes: string;
  tags: string;
}

// The amount without its sign: the field shows what a person means by an amount, the server takes only
// positive ones, and `type` says which way the money went.
const fieldsOf = (t: Transaction): Fields => ({
  date: t.date,
  description: t.description ?? '',
  merchant: t.merchant ?? '',
  amount: String(Math.abs(t.amount)),
  type: t.type,
  category: t.categoryName,
  notes: t.notes ?? '',
  tags: (t.tags ?? []).join(', '),
});

interface Props {
  transaction: Transaction;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Mobile counterpart to frontend/src/pages/Ledger.tsx's EditTransactionModal -- the full edit
 * form (date/amount/merchant/type/category/notes/tags), not just LedgerScreen's own row-tap
 * "change category" shortcut, which only ever calls transactionsApi.updateCategory. Wires
 * transactionsApi.update, which has existed in this file since Phase 0 with zero call sites (the
 * gap this screen closes).
 *
 * notes/tags are sent as their literal current value, never funneled through `|| null` -- the
 * backend's UpdateRequest treats a null field as "leave unchanged," so that would make clearing
 * existing notes down to empty silently no-op instead of actually clearing them. Same reasoning
 * as web's identical comment on this exact point.
 */
export function EditTransactionSheet({ transaction, onClose, onSaved }: Props) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const singleFlight = useSingleFlight();

  // What is being edited, and what was typed over it. Apart, so that when the payment was changed elsewhere
  // the latest values can come in under what was typed.
  const [base, setBase] = useState(transaction);
  const [typed, setTyped] = useState<Partial<Fields>>({});
  const { date, description, merchant, amount, type, category, notes, tags } = { ...fieldsOf(base), ...typed };
  const set = (patch: Partial<Fields>) => setTyped((t) => ({ ...t, ...patch }));
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amountValid = amount.length > 0 && Number(amount) > 0;
  const canSave = description.trim().length > 0 && amountValid && date !== null;

  /** Someone, or Fynora itself, changed the payment while this was open. */
  async function takeLatest(): Promise<string> {
    // The list this was opened from holds the old one too: opened again from there, it would be refused again.
    invalidateFinancialData(queryClient);
    const latest = await readPayment(base.id, base.date).catch(() => null);
    if (!latest) return 'This payment changed since you opened it. Close it and open it again to change it.';
    setBase(latest);
    return 'This payment changed since you opened it. What you typed is kept. Save again to use it.';
  }

  /** Deleting the category moved this payment to another one, a change like any other: read again, or the save
   *  would be refused as stale. */
  async function afterCategoryDeleted() {
    set({ category: null });
    const latest = await readPayment(base.id, base.date).catch(() => null);
    if (!latest) return;
    setBase(latest);
    setTyped(({ category: picked, ...rest }) => (picked ? { ...rest, category: picked } : rest));
  }

  async function save() {
    if (!canSave || !date) return;
    setError(null);
    await singleFlight(async () => {
      setSaving(true);
      const startedAt = requestStartedAt();
      try {
        // Asked only for a category change alone: the similar rows are looked up by the payee and
        // direction stored now, and an edit to the description or type changes both. Without a
        // scope the server changes this row only, as before the choice existed.
        const categoryChanged = category !== null && category !== base.categoryName;
        const payeeUnchanged = description === (base.description ?? '') && type === base.type;
        let applyTo: CategoryScope | undefined;
        if (categoryChanged && payeeUnchanged) {
          const scope = await askCategoryScope(base.id, { category, type, queryClient });
          if (scope === null) return;
          applyTo = scope;
        }
        const payload: UpdateTransactionPayload = {
          date,
          description,
          merchant,
          amount: parseFloat(amount),
          type,
          // null here (only reachable via onSelectedCategoryDeleted below) means "leave unchanged"
          // per this same file's notes/tags comment on the update contract -- which is correct in
          // that specific case: CategoryService.delete's own reassignment already moved this
          // transaction server-side before that callback could ever fire.
          categoryName: category,
          notes: notes.trim(),
          tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
          ...(applyTo ? { applyTo } : {}),
          // None from an older server, or from a list saved before this field came.
          ...(base.version === undefined ? {} : { version: base.version }),
        };
        await transactionsApi.update(base.id, payload);
        hapticSuccess();
        // Every screen deriving totals/charts from this transaction (Dashboard, Reports,
        // Insights, Budgets) is now stale -- same invalidation Ledger's own delete/recategorize
        // actions already trigger.
        invalidateFinancialData(queryClient);
        onSaved();
      } catch (e) {
        hapticError();
        if ([TXN_CHANGED_SINCE, CONFLICT].includes(refusalCode(e) ?? '')) {
          setError(await takeLatest());
          return;
        }
        reportTransportFailure(e, 'edit-transaction:save', startedAt);
        setError(toUserMessage(e, "We couldn't save these changes. Please try again."));
      } finally {
        setSaving(false);
      }
    });
  }

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={saving ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable
          style={styles.backdrop}
          onPress={saving ? undefined : onClose}
          disabled={saving}
          accessibilityLabel="Close edit transaction"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
            <Text style={[styles.title, { color: c.ink }]}>Edit transaction</Text>

            <DateField label="Date" value={date} onChange={(v) => set({ date: v })} maximumDate={latestTransactionDay()} />

            <Text style={[styles.sectionLabel, { color: c.muted }]}>Type</Text>
            <View style={styles.typeRow}>
              {(['EXPENSE', 'INCOME'] as const).map((t) => (
                <Pressable
                  key={t}
                  onPress={() => { hapticSelectionIfChanged(type, t); set({ type: t }); }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: type === t }}
                  style={[
                    styles.typeChip,
                    { borderColor: c.border },
                    type === t && { backgroundColor: c.primaryLight, borderColor: c.primary },
                  ]}
                >
                  <Text style={[styles.typeChipText, { color: type === t ? c.primary : c.muted }]}>
                    {t === 'EXPENSE' ? 'Expense' : 'Income'}
                  </Text>
                </Pressable>
              ))}
            </View>

            <TextField label="Description" value={description} onChangeText={(v) => set({ description: v })} />
            <TextField label="Merchant" value={merchant} onChangeText={(v) => set({ merchant: v })} />
            <TextField
              label="Amount"
              value={amount}
              onChangeText={(v) => set({ amount: v })}
              keyboardType="decimal-pad"
              error={amount.length > 0 && !amountValid ? 'Amount must be greater than zero.' : null}
            />

            <Text style={[styles.sectionLabel, { color: c.muted }]}>Category</Text>
            <Pressable
              onPress={() => setCategoryPickerOpen(true)}
              style={[styles.picker, { borderColor: c.border }]}
              accessibilityRole="button"
              accessibilityLabel="Category"
            >
              <Text style={[styles.pickerValue, { color: category ? c.ink : c.muted }]}>
                {category ?? 'Choose a category…'}
              </Text>
            </Pressable>

            <TextField label="Notes" value={notes} onChangeText={(v) => set({ notes: v })} multiline />
            <TextField
              label="Tags (comma-separated)"
              value={tags}
              onChangeText={(v) => set({ tags: v })}
              placeholder="e.g. shared, recurring"
              autoCapitalize="none"
            />

            {error ? <Text style={[styles.error, { color: c.dangerInk }]}>{error}</Text> : null}
            <View style={styles.action}>
              <Button label={saving ? 'Saving…' : 'Save Changes'} onPress={() => void save()} loading={saving} disabled={!canSave} />
              <Button label="Cancel" variant="link" onPress={onClose} disabled={saving} />
            </View>
          </ScrollView>
        </GlassSurface>
      </KeyboardAvoidingView>

      <CategoryPickerModal
        visible={categoryPickerOpen}
        selectedName={category}
        onSelect={(c2: CategoryOption) => set({ category: c2.name })}
        onClose={() => setCategoryPickerOpen(false)}
        onSelectedCategoryDeleted={() => void afterCategoryDeleted()}
      />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  scroll: { flexGrow: 0 },
  title: { fontSize: 17, fontWeight: '700', marginBottom: spacing.sm },
  sectionLabel: { fontSize: 11, textTransform: 'uppercase', marginTop: spacing.sm, marginBottom: 4 },
  typeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  typeChip: {
    flex: 1, borderWidth: 1, borderRadius: radius.md, paddingVertical: 10, alignItems: 'center',
  },
  typeChipText: { fontSize: 13, fontWeight: '600' },
  picker: { borderWidth: 1, borderRadius: radius.md, padding: 12, marginBottom: spacing.xs },
  pickerValue: { fontSize: 15 },
  error: { fontSize: 13, marginTop: spacing.xs },
  action: { marginTop: spacing.md, gap: spacing.xs, marginBottom: spacing.sm },
});
