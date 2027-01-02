import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { categoriesApi, type CategoryOption, type CategoryUsage } from '../api/endpoints';
import { toUserMessage } from '../lib/apiError';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { reportTransportFailure, requestStartedAt } from '../lib/monitoring';
import { useSingleFlight } from '../lib/useSingleFlight';
import { radius, spacing, useTheme } from '../theme';
import { Button } from './Button';

interface Props {
  category: CategoryOption;
  /** Where its payments go. Chosen outside: each place that shows this has its own list. */
  target: CategoryOption | null;
  onChooseTarget: () => void;
  onBusy?: (busy: boolean) => void;
  onDeleted: () => void;
  /** Left out where the sheet has its own way back. */
  onCancel?: () => void;
}

/**
 * What deleting a category would touch (transactions/budget/rules/learning rows), and the delete. It
 * requires a reassignment target before allowing the delete IF anything depends on this category (matching
 * CategoryService.delete's own server-side requirement -- this is a UX head start on that check,
 * not a substitute for it).
 */
export function CategoryDeleteForm({ category, target, onChooseTarget, onBusy, onDeleted, onCancel }: Props) {
  const c = useTheme();
  const singleFlight = useSingleFlight();

  const [usage, setUsage] = useState<CategoryUsage | null>(null);
  const [usageFailed, setUsageFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A fresh mount per category, so there is nothing to reset here.
  useEffect(() => {
    let cancelled = false;
    categoriesApi.usage(category.id)
      .then((u) => { if (!cancelled) setUsage(u); })
      .catch(() => { if (!cancelled) { setUsage(null); setUsageFailed(true); } });
    return () => { cancelled = true; };
  }, [category.id]);

  const hasDependents = usage != null
    && (usage.transactionCount > 0 || usage.hasBudget || usage.ruleCount > 0 || usage.learningRowCount > 0);
  const canDelete = usage != null && (!hasDependents || target != null);

  async function confirm() {
    if (!canDelete) return;
    setError(null);
    await singleFlight(async () => {
      setDeleting(true);
      onBusy?.(true);
      const startedAt = requestStartedAt();
      try {
        await categoriesApi.delete(category.id, target?.id);
        hapticSuccess();
        onDeleted();
      } catch (e) {
        hapticError();
        reportTransportFailure(e, 'category-delete:confirm', startedAt);
        setError(toUserMessage(e, "We couldn't delete this category. Please try again."));
      } finally {
        setDeleting(false);
        onBusy?.(false);
      }
    });
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
      <Text style={[styles.title, { color: c.ink }]}>
        Delete <Text style={{ fontWeight: '700' }}>{category.name}</Text>?
      </Text>

      {usage ? (
        <View style={styles.usageList}>
          <Text style={[styles.usageItem, { color: c.muted }]}>
            {usage.transactionCount} transaction{usage.transactionCount === 1 ? '' : 's'}
          </Text>
          {usage.hasBudget ? <Text style={[styles.usageItem, { color: c.muted }]}>1 budget</Text> : null}
          {usage.ruleCount > 0 ? (
            <Text style={[styles.usageItem, { color: c.muted }]}>
              {usage.ruleCount} rule{usage.ruleCount === 1 ? '' : 's'}
            </Text>
          ) : null}
          {usage.learningRowCount > 0 ? (
            <Text style={[styles.usageItem, { color: c.muted }]}>
              {usage.learningRowCount} saved merchant rule{usage.learningRowCount === 1 ? '' : 's'}
            </Text>
          ) : null}
        </View>
      ) : null}

      {usageFailed ? (
        <Text style={[styles.warning, { color: c.warningInk }]}>
          We couldn&apos;t check what this category is used for. Please try again.
        </Text>
      ) : null}

      {hasDependents ? (
        <View style={styles.reassign}>
          <Text style={[styles.sectionLabel, { color: c.muted }]}>Move everything to</Text>
          <Pressable
            onPress={onChooseTarget}
            disabled={deleting}
            style={[styles.picker, { borderColor: c.border }]}
            accessibilityRole="button"
          >
            <Text style={[styles.pickerValue, { color: target ? c.ink : c.muted }]}>
              {target?.name ?? 'Choose a category…'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {error ? <Text style={[styles.error, { color: c.dangerInk }]}>{error}</Text> : null}
      <View style={styles.action}>
        <Button
          label={deleting ? 'Deleting…' : 'Delete'}
          onPress={() => void confirm()}
          loading={deleting}
          disabled={!canDelete}
        />
        {onCancel ? <Button label="Cancel" variant="link" onPress={onCancel} disabled={deleting} /> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  title: { fontSize: 16, marginBottom: spacing.sm },
  usageList: { gap: 2, marginBottom: spacing.sm },
  usageItem: { fontSize: 13 },
  warning: { fontSize: 12, marginBottom: spacing.sm },
  reassign: { marginBottom: spacing.sm },
  sectionLabel: { fontSize: 11, textTransform: 'uppercase', marginBottom: 4 },
  picker: { borderWidth: 1, borderRadius: radius.md, padding: 12 },
  pickerValue: { fontSize: 14 },
  error: { fontSize: 13, marginBottom: spacing.sm },
  action: { marginTop: spacing.sm, gap: spacing.xs, marginBottom: spacing.sm },
});
