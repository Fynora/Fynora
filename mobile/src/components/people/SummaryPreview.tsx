import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { radius, spacing, typography, useTheme } from '../../theme';

/** The exact summary, shown before it leaves: it may carry the user's own notes. The share sheet
 *  opens over it, and it closes once the sheet is done: closing it first would leave iOS presenting
 *  the sheet from a screen that is going away. */
export function SummaryPreview({ to, text, hasNotes, onClose }: { to: string; text: string; hasNotes: boolean; onClose: () => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const [sharing, setSharing] = useState(false);
  async function share() {
    setSharing(true);
    try {
      await Share.share({ message: text });
    } catch {
      // The share sheet could not open: nothing was sent.
    }
    onClose();
  }
  return (
    <AppModal visible animationType="slide" transparent onRequestClose={sharing ? () => {} : onClose}>
      <View style={styles.flex}>
        <Pressable
          style={styles.backdrop}
          onPress={sharing ? undefined : onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{`Share with ${to}`}</Text>
          <View style={[styles.previewBox, { borderColor: c.border, backgroundColor: c.inputBg }]}>
            <Text selectable style={[typography.bodyM, { color: c.ink }]}>{text}</Text>
          </View>
          {hasNotes ? (
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>Your notes on these payments are in it. Check it before you send it.</Text>
          ) : null}
          <Button label="Share" onPress={() => void share()} loading={sharing} />
          <Button label="Cancel" variant="link" onPress={onClose} disabled={sharing} />
        </GlassSurface>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.md, paddingTop: spacing.md,
    gap: spacing.sm,
  },
  previewBox: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm },
});
