import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FaceBody } from '../../components/sheet/SheetParts';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';

function Pick({ icon, title, text, main = false, onPress }: {
  icon: React.ComponentProps<typeof Ionicons>['name']; title: string; text: string; main?: boolean; onPress: () => void;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}. ${text}`}
      style={({ pressed }) => [styles.pick, { borderColor: main ? c.primary : withAlpha(c.ink, 0.16) }, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={20} color={c.ink} />
      <View style={styles.grow}>
        <Text style={[typography.labelM, { color: c.ink }]}>{title}</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{text}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.mutedInk} />
    </Pressable>
  );
}

/** How to add an account: from a statement, which fills everything in, or by hand. */
export function AddFace({ onImport, onByHand }: { onImport: () => void; onByHand: () => void }) {
  return (
    <FaceBody>
      <Pick main icon="cloud-upload-outline" title="Import a statement" text="Fynora fills in the bank, number and balance" onPress={onImport} />
      <Pick icon="create-outline" title="Add it by hand" text="For a wallet, or before your first statement" onPress={onByHand} />
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 64, borderWidth: 1.5, borderRadius: radius.lg, padding: spacing.md },
  pressed: { opacity: 0.75 },
  grow: { flex: 1 },
});
