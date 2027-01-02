import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CategoryOption } from '../api/endpoints';
import { GlassSurface } from '../components/GlassSurface';
import { radius, spacing } from '../theme';
import { AppModal } from './AppModal';
import { CategoryDeleteForm } from './CategoryDeleteForm';
import { CategoryPickerModal } from './CategoryPickerModal';

interface Props {
  category: CategoryOption;
  onClose: () => void;
  onDeleted: () => void;
}

/** CategoryDeleteForm in a window of its own. Mobile counterpart to frontend/src/components/CategoryDeleteDialog.tsx. */
export function CategoryDeleteSheet({ category, onClose, onDeleted }: Props) {
  const insets = useSafeAreaInsets();
  const [target, setTarget] = useState<CategoryOption | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <AppModal visible animationType="slide" transparent onRequestClose={deleting ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={deleting ? undefined : onClose} disabled={deleting} accessibilityLabel="Close delete category" />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <CategoryDeleteForm
            category={category} target={target} onChooseTarget={() => setPickerOpen(true)} onBusy={setDeleting} onDeleted={onDeleted} onCancel={onClose}
          />
        </GlassSurface>
      </KeyboardAvoidingView>

      <CategoryPickerModal
        visible={pickerOpen}
        selectedName={target?.name ?? null}
        excludeCategoryId={category.id}
        allowManage={false}
        onSelect={setTarget}
        onClose={() => setPickerOpen(false)}
      />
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
});
