import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CategoryOption } from '../api/endpoints';
import { GlassSurface } from '../components/GlassSurface';
import { radius, spacing, useTheme } from '../theme';
import { AppModal } from './AppModal';
import { CategoryLookForm } from './CategoryLookForm';

interface Props {
  mode: 'create' | 'edit';
  initialName: string;
  /** Required for mode 'edit'. */
  category?: CategoryOption;
  onClose: () => void;
  onSaved: (category: CategoryOption) => void;
}

/** CategoryLookForm in a window of its own. Mobile counterpart to frontend/src/components/CategoryCreateEditPanel.tsx. */
export function CategoryEditSheet({ mode, initialName, category, onClose, onSaved }: Props) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  return (
    <AppModal visible animationType="slide" transparent onRequestClose={saving ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable style={styles.backdrop} onPress={saving ? undefined : onClose} disabled={saving} accessibilityLabel="Close category editor" />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text style={[styles.title, { color: c.ink }]}>{mode === 'create' ? 'New category' : 'Edit category'}</Text>
          <CategoryLookForm mode={mode} initialName={initialName} category={category} onBusy={setSaving} onSaved={onSaved} onCancel={onClose} />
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
  title: { fontSize: 17, fontWeight: '700', marginBottom: spacing.sm },
});
