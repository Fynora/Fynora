import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { colorHexFor, iconNameFor } from '../lib/categoryIcons';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { radius, spacing, typography, useTheme } from '../theme';
import { withAlpha } from '../theme/glass';
import { CategoryTile } from './CategoryTile';
import { TextLink } from './sheet/SheetParts';
import { TextInput } from './TextInput';

interface Props {
  selectedName: string | null;
  /** What is in the search box. The caller holds it, so that coming back to the list finds it again. */
  query: string;
  onQuery: (query: string) => void;
  onPick: (category: CategoryOption) => void;
  excludeCategoryId?: string;
  /** Left out, categories cannot be made, edited or deleted from here. */
  onCreate?: (name: string) => void;
  onEdit?: (category: CategoryOption) => void;
  onDelete?: (category: CategoryOption) => void;
  /** Four to a row where there is room for that. */
  tiles?: boolean;
}

/** The categories with a search box, for the picker window and for the payment's sheet. */
export function CategoryList({ selectedName, query, onQuery, onPick, excludeCategoryId, onCreate, onEdit, onDelete, tiles = false }: Props) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  const roomy = useWindowDimensions().width >= 360 && !largeText;
  const [editingOwn, setEditingOwn] = useState(false);
  const allowManage = onCreate !== undefined;
  const categoriesQ = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list() });
  // Memoized, not just `?? []` inline: that fallback array is a fresh reference every render,
  // which would make both useMemo hooks below (keyed on `categories`) recompute on every render
  // regardless of whether the actual data changed.
  //
  // The `typeof cat.name === 'string'` filter guards against FYNORA-MOBILE-5: this can draw from
  // whatever is already in the ['categories'] query cache -- including data just restored from the
  // persisted AsyncStorage cache (queryClient.ts) before the real network fetch has resolved. A malformed row there
  // (however it got in) used to crash the whole render tree via `cat.name.toLowerCase()` with no
  // way to recover; dropping the row here is a silent, safe degrade instead of a blanked app.
  const categories = useMemo(
    () => (categoriesQ.data ?? []).filter((cat): cat is CategoryOption => typeof cat.name === 'string'),
    [categoriesQ.data]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories
      .filter((cat) => cat.id !== excludeCategoryId)
      .filter((cat) => !q || cat.name.toLowerCase().includes(q));
  }, [categories, excludeCategoryId, query]);

  const exactMatch = useMemo(
    () => categories.some((cat) => cat.name.toLowerCase() === query.trim().toLowerCase()),
    [categories, query]
  );
  // Not gated on query.trim().length > 0: matches web's CategoryCombobox, whose own "+ New
  // category" row is visible before anything is typed (showCreateRow = !exactMatch there, no
  // length check). Requiring a typed name first meant the only way to discover category creation
  // was to already know the trick -- opening the picker and looking at the list showed nothing
  // inviting you to create one. An empty query can never exactMatch a real category name, so this
  // row is visible by default and only disappears once the typed text matches an existing category
  // exactly (nothing useful to "create" at that point).
  const showCreateRow = allowManage && !exactMatch;


  const asTiles = tiles && roomy && !editingOwn;
  return (
    <>
      <TextInput
        value={query}
        onChangeText={onQuery}
        placeholder="Search or create a category…"
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Search categories"
        style={[styles.search, { backgroundColor: c.inputBg, borderColor: c.border, color: c.ink }]}
      />

      {categoriesQ.isError ? (
        <Text style={[styles.notice, { color: c.warningInk }]}>We couldn&apos;t load categories. Please try again.</Text>
      ) : null}

      {asTiles ? (
        <ScrollView testID="category-tiles" keyboardShouldPersistTaps="handled" style={styles.list} contentContainerStyle={styles.tiles}>
          {showCreateRow ? (
            <Pressable
              onPress={() => onCreate(query.trim())} accessibilityRole="button"
              accessibilityLabel={query.trim() ? `Create category "${query.trim()}"` : 'Create a new category'}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <View style={[styles.newTile, { borderColor: c.mutedInk }]}><Ionicons name="add" size={24} color={c.ink} /></View>
              <Text style={[typography.bodyS, styles.tileName, { color: c.ink }]} numberOfLines={2}>{query.trim() ? `Create "${query.trim()}"` : 'New category'}</Text>
            </Pressable>
          ) : null}
          {filtered.map((item) => {
            const isSelected = item.name === selectedName;
            return (
              <Pressable
                key={item.id} testID={`category-${item.name}`} onPress={() => onPick(item)} accessibilityRole="button" accessibilityLabel={item.name}
                accessibilityState={{ selected: isSelected }}
                style={({ pressed }) => [styles.tile, isSelected && { backgroundColor: withAlpha(c.ink, 0.07) }, pressed && styles.pressed]}
              >
                <CategoryTile icon={item.icon} color={item.color} size={46} />
                <Text style={[isSelected ? typography.labelS : typography.bodyS, styles.tileName, { color: c.ink }]} numberOfLines={2}>{item.name}</Text>
              </Pressable>
            );
          })}
          {onEdit && filtered.some((item) => !item.isSystem) ? (
            <View style={styles.manage}><TextLink label="Edit your categories" onPress={() => setEditingOwn(true)} /></View>
          ) : null}
        </ScrollView>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          style={styles.list}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            showCreateRow ? (
              <Pressable
                onPress={() => onCreate(query.trim())}
                style={[styles.row, { borderBottomColor: c.border }]}
                accessibilityRole="button"
                accessibilityLabel={query.trim() ? `Create category "${query.trim()}"` : 'Create a new category'}
              >
                <View style={[styles.iconBadge, { backgroundColor: c.primaryLight }]}>
                  <Ionicons name="add" size={16} color={c.primary} />
                </View>
                <Text style={[styles.rowText, { color: c.primary, flex: 1 }]} numberOfLines={1}>
                  {query.trim() ? `Create "${query.trim()}"` : 'New category'}
                </Text>
              </Pressable>
            ) : undefined
          }
          renderItem={({ item }) => {
            const isSelected = item.name === selectedName;
            return (
              <View style={[styles.row, { borderBottomColor: c.border }]}>
                <Pressable
                  onPress={() => onPick(item)}
                  style={styles.rowMain}
                  accessibilityRole="button"
                  accessibilityLabel={item.aiCreationReason ? `${item.name}. Created by Fynora: ${item.aiCreationReason}` : item.name}
                  accessibilityState={{ selected: isSelected }}
                  testID={`category-${item.name}`}
                >
                  <View style={[styles.iconBadge, { backgroundColor: colorHexFor(item.color) }]}>
                    <Ionicons name={iconNameFor(item.icon)} size={16} color="#FFFFFF" />
                  </View>
                  <Text style={[styles.rowText, { color: isSelected ? c.primary : c.ink }]} numberOfLines={largeText ? 2 : 1}>
                    {item.name}
                  </Text>
                  {item.aiCreationReason ? (
                    <View>
                      <Ionicons name="sparkles" size={12} color={c.primary} />
                    </View>
                  ) : null}
                  {isSelected ? (
                    <Text
                      style={[styles.check, { color: c.primary }]}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                    >
                      ✓
                    </Text>
                  ) : null}
                </Pressable>
                {/* System categories (isSystem) can't be renamed or removed -- CategoryService's
                    own guard on the backend rejects it, so there's nothing useful an edit/delete
                    icon here could do beyond hand the user a 400. */}
                {allowManage && !item.isSystem ? (
                  <View style={styles.rowActions}>
                    <Pressable
                      onPress={() => onEdit?.(item)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${item.name}`}
                      style={styles.rowActionButton}
                    >
                      <Ionicons name="pencil-outline" size={16} color={c.muted} />
                    </Pressable>
                    <Pressable
                      onPress={() => onDelete?.(item)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${item.name}`}
                      style={styles.rowActionButton}
                    >
                      <Ionicons name="trash-outline" size={16} color={c.danger} />
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          }}
          ListEmptyComponent={
            categoriesQ.isLoading ? undefined : (
              <Text style={[styles.notice, { color: c.muted }]}>No categories match &quot;{query}&quot;.</Text>
            )
          }
        />
      )}
    </>
  );
}

const ROW_HEIGHT = 52;

const styles = StyleSheet.create({
  search: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: spacing.sm,
  },
  notice: { fontSize: 12, textAlign: 'center', paddingVertical: spacing.md },
  // flexShrink:1 is load-bearing -- see OptionPickerModal's identical note: without it, Yoga lays
  // this FlatList out at full content height and the sheet's maxHeight just clips the tail rather
  // than making it scroll.
  list: { flexGrow: 0, flexShrink: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: ROW_HEIGHT,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8 },
  rowText: { fontSize: 15, flex: 1 },
  iconBadge: {
    width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
  },
  check: { fontSize: 16, fontWeight: '700', marginLeft: spacing.xs },
  // gap: spacing.md (16), not spacing.sm (8) -- each button below carries hitSlop={8}, and at an
  // 8pt gap their hit regions overlapped by 8pt (8+8=16 > 8), so a tap meant for Edit could land
  // on Delete. Same bug, same fix shape, as LedgerScreen's row-action icons (see that file's own
  // sourceButton comment): widen the gap to match twice the hitSlop instead of shrinking hitSlop
  // to fit the gap, since these are borderless icons that already sit at a small 24x24pt box.
  rowActions: { flexDirection: 'row', gap: spacing.md, paddingLeft: spacing.sm },
  rowActionButton: { padding: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', paddingBottom: spacing.md },
  tile: { width: '25%', alignItems: 'center', gap: 6, paddingVertical: spacing.sm, paddingHorizontal: 2, borderRadius: radius.lg },
  newTile: { width: 46, height: 46, borderRadius: 14, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  tileName: { textAlign: 'center' },
  manage: { width: '100%', alignItems: 'center' },
  pressed: { opacity: 0.6 },
});
