import { useState } from 'react';
import {
  KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View
} from 'react-native';
import { AppModal } from './AppModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Button } from './Button';
import { TextField } from './TextField';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { hapticError, hapticSelectionIfChanged, hapticSuccess } from '../lib/haptics';
import { toUserMessage } from '../lib/apiError';
import { reportTransportFailure, requestStartedAt } from '../lib/monitoring';
import { iconNameFor } from '../lib/categoryIcons';
import { useSingleFlight } from '../lib/useSingleFlight';
import { radius, spacing, useTheme } from '../theme';
import { GlassSurface } from '../components/GlassSurface';

interface Props {
  mode: 'create' | 'edit';
  initialName: string;
  /** Required for mode 'edit' -- its id is what gets PATCHed, and its icon/color seed the pickers
   *  below (an edit that doesn't touch icon/color still resends the current ones, matching
   *  CategoryService.rename's own "update this field if non-null" semantics). */
  category?: CategoryOption;
  onClose: () => void;
  onSaved: (category: CategoryOption) => void;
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

/**
 * Mobile counterpart to frontend/src/components/CategoryCreateEditPanel.tsx -- name, an icon
 * grid, and a color row, drawn from the same curated CategoryPalette vocabulary
 * (categoriesApi.options(), cached with staleTime: Infinity for the identical reason web's does:
 * this is static reference data that only needs fetching once per session).
 */
export function CategoryEditSheet({ mode, initialName, category, onClose, onSaved }: Props) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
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
  const [icon, setIcon] = useState(category?.icon ?? 'tag');
  const [color, setColor] = useState(category?.color ?? 'gray');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) {
      setError('Enter a name for this category.');
      return;
    }
    setError(null);
    await singleFlight(async () => {
      setSaving(true);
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
          accessibilityLabel="Close category editor"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
            <Text style={[styles.title, { color: c.ink }]}>
              {mode === 'create' ? 'New category' : 'Edit category'}
            </Text>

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
                    style={[
                      styles.colorDot,
                      // The edge keeps slate and navy visible on the dark sheet.
                      { backgroundColor: col.label, borderWidth: isSelected ? 2 : 1, borderColor: isSelected ? c.ink : c.muted },
                    ]}
                  >
                    {isSelected ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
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
            <Button label="Cancel" variant="link" onPress={onClose} disabled={saving} />
          </View>
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  title: { fontSize: 17, fontWeight: '700', marginBottom: spacing.sm },
  sectionLabel: { fontSize: 11, textTransform: 'uppercase', marginTop: spacing.md, marginBottom: spacing.xs },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  iconCell: {
    width: 40, height: 40, borderRadius: radius.md, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  colorRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  colorDot: {
    width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
  },
  notice: { borderRadius: radius.md, padding: 10, marginTop: spacing.sm, gap: 2 },
  noticeText: { fontSize: 12 },
  error: { fontSize: 13, marginTop: spacing.sm },
  action: { marginTop: spacing.md, gap: spacing.xs, marginBottom: spacing.sm },
});
