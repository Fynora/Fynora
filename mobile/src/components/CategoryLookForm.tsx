import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { toUserMessage } from '../lib/apiError';
import { iconNameFor } from '../lib/categoryIcons';
import { hapticError, hapticSelectionIfChanged, hapticSuccess } from '../lib/haptics';
import { reportTransportFailure, requestStartedAt } from '../lib/monitoring';
import { suggestCategoryLook } from '../lib/suggestCategoryLook';
import { useSingleFlight } from '../lib/useSingleFlight';
import { radius, spacing, useTheme } from '../theme';
import { Button } from './Button';
import { TextField } from './TextField';

interface Props {
  mode: 'create' | 'edit';
  initialName: string;
  /** Required for mode 'edit' -- its id is what gets PATCHed, and its icon/color seed the pickers
   *  below (an edit that doesn't touch icon/color still resends the current ones, matching
   *  CategoryService.rename's own "update this field if non-null" semantics). */
  category?: CategoryOption;
  /** A new category's icon and colour follow its name until one is chosen. */
  suggest?: boolean;
  /** The categories there are: a name one of them has is refused before it is sent. */
  taken?: CategoryOption[];
  onBusy?: (busy: boolean) => void;
  onSaved: (category: CategoryOption) => void;
  /** Left out where the sheet has its own way back. */
  onCancel?: () => void;
}

/** Where the first icon to share a drawing is not the one it shows: a shirt, picked for clothes, must not become a
 *  washing machine on the web. */
const DRAWN_AS: Record<string, string> = { 'shirt-outline': 'shirt', 'fast-food-outline': 'sandwich' };

function onePerDrawing(icons: { token: string; label: string }[], current: string | undefined) {
  const taken = new Set(current ? [iconNameFor(current)] : []);
  const offered = new Set(icons.map((i) => i.token));
  return icons.filter(({ token }) => {
    if (token === current) return true;
    const drawing = iconNameFor(token);
    const shown = DRAWN_AS[drawing];
    if (shown && shown !== token && offered.has(shown)) return false;
    if (taken.has(drawing)) return false;
    taken.add(drawing);
    return true;
  });
}

/** A category's name, colour and icon, in the window that edits one and in the payment's sheet. The icons and colours
 *  are the server's list, which is read once. */
export function CategoryLookForm({ mode, initialName, category, suggest = false, taken, onBusy, onSaved, onCancel }: Props) {
  const c = useTheme();
  const singleFlight = useSingleFlight();
  const optionsQ = useQuery({
    queryKey: ['category-options'],
    queryFn: () => categoriesApi.options(),
    staleTime: Infinity,
  });
  const options = optionsQ.data ?? { icons: [], colors: [] };
  // Several icons share the phone's nearest drawing (cat, dog and pets are one paw). Each drawing is offered
  // once; the one this category already has is the one kept.
  const icons = onePerDrawing(options.icons, category?.icon);

  const [name, setName] = useState(initialName);
  // Chosen by hand. Until then a new category takes the look its name suggests, when that is asked for.
  const [chosenIcon, setIcon] = useState<string | null>(null);
  const [chosenColor, setColor] = useState<string | null>(null);
  const look = mode === 'create' && suggest ? suggestCategoryLook(name) : { icon: category?.icon ?? 'tag', color: category?.color ?? 'gray' };
  const icon = chosenIcon ?? look.icon;
  const color = chosenColor ?? look.color;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) {
      setError('Enter a name for this category.');
      return;
    }
    const same = taken?.find((other) => other.id !== category?.id && other.name.toLowerCase() === name.trim().toLowerCase());
    if (same) {
      setError(`You already have ${same.name}.`);
      return;
    }
    setError(null);
    await singleFlight(async () => {
      setSaving(true);
      onBusy?.(true);
      const startedAt = requestStartedAt();
      try {
        const saved = mode === 'create'
          ? await categoriesApi.create(name.trim(), icon, color)
          : await categoriesApi.update(category!.id, { name: name.trim(), icon, color });
        hapticSuccess();
        onSaved(saved);
      } catch (e) {
        hapticError();
        reportTransportFailure(e, mode === 'create' ? 'category-edit:create' : 'category-edit:update', startedAt);
        setError(toUserMessage(e, "We couldn't save this category. Please try again."));
      } finally {
        setSaving(false);
        onBusy?.(false);
      }
    });
  }

  return (
    <>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
        <TextField
          label="Name"
          value={name}
          onChangeText={(v) => { setName(v.slice(0, 80)); setError(null); }}
          autoFocus
          autoCapitalize="words"
          testID="category-name-input"
        />

        {mode === 'edit' && category?.aiCreationReason ? (
          <View style={[styles.notice, { backgroundColor: c.primaryLight }]}>
            <Text style={[styles.noticeText, { color: c.primary }]}>
              Created by Fynora: {category.aiCreationReason}
            </Text>
          </View>
        ) : null}

        {optionsQ.isError ? (
          <View style={[styles.notice, { backgroundColor: c.warningBg }]}>
            <Text style={[styles.noticeText, { color: c.warningInk }]}>We couldn&apos;t load icons and colors.</Text>
            <Button label="Retry" variant="link" onPress={() => void optionsQ.refetch()} />
          </View>
        ) : null}

        <Text style={[styles.sectionLabel, { color: c.muted }]}>Color</Text>
        <View style={styles.colorRow}>
          {options.colors.map((col) => {
            const isSelected = color === col.token;
            return (
              <Pressable
                key={col.token}
                onPress={() => { hapticSelectionIfChanged(color, col.token); setColor(col.token); }}
                accessibilityRole="button"
                accessibilityLabel={col.token}
                accessibilityState={{ selected: isSelected }}
                style={styles.colorCell}
              >
                {/* The edge keeps slate and navy visible on the dark sheet. */}
                <View testID={`color-${col.token}`} style={[styles.colorDot, { backgroundColor: col.label, borderWidth: isSelected ? 2 : 1, borderColor: isSelected ? c.ink : c.muted }]}>
                  {isSelected ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                </View>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.sectionLabel, { color: c.muted }]}>Icon</Text>
        <View style={styles.iconGrid}>
          {icons.map((i) => {
            const isSelected = icon === i.token;
            return (
              <Pressable
                key={i.token}
                onPress={() => { hapticSelectionIfChanged(icon, i.token); setIcon(i.token); }}
                accessibilityRole="button"
                accessibilityLabel={i.label}
                hitSlop={spacing.xs / 2}
                accessibilityState={{ selected: isSelected }}
                style={[
                  styles.iconCell,
                  {
                    borderColor: isSelected ? c.primary : c.border,
                    backgroundColor: isSelected ? c.primaryLight : 'transparent',
                  },
                ]}
              >
                <Ionicons name={iconNameFor(i.token)} size={18} color={isSelected ? c.primary : c.muted} />
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
      {error ? <Text style={[styles.error, { color: c.dangerInk }]}>{error}</Text> : null}
      <View style={styles.action}>
        <Button
          label={saving ? 'Saving…' : 'Save'}
          onPress={() => void save()}
          loading={saving}
          disabled={name.trim().length === 0}
        />
        {onCancel ? <Button label="Cancel" variant="link" onPress={onCancel} disabled={saving} /> : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  sectionLabel: { fontSize: 11, textTransform: 'uppercase', marginTop: spacing.md, marginBottom: spacing.xs },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  iconCell: {
    width: 40, height: 40, borderRadius: radius.md, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  // The dots line up with the heading; their cells reach past it.
  colorRow: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -spacing.sm },
  colorCell: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  colorDot: {
    width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
  },
  notice: { borderRadius: radius.md, padding: 10, marginTop: spacing.sm, gap: 2 },
  noticeText: { fontSize: 12 },
  error: { fontSize: 13, marginTop: spacing.sm },
  action: { marginTop: spacing.md, gap: spacing.xs, marginBottom: spacing.sm },
});
