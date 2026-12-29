import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppModal } from '../AppModal';
import { GlassSurface } from '../GlassSurface';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, spacing, typography, useTheme } from '../../theme';

interface Props {
  visible: boolean;
  onClose: () => void;
  onImportStatement: () => void;
  onAddTransaction: () => void;
  onAddGoal: () => void;
  /** Left out while Ask Fyn's ready answers are off. */
  onAskFyn?: () => void;
}

/** The longest word on a tile, "transaction", at the default text size. */
const WIDEST_WORD = 76;

/** How far the menu's words grow: past this "statement" no longer fits on one line of its card. */
const MAX_TEXT = 2;

/** Whether three tiles across still fit their words; if not, they become full-width rows. */
export function tilesFit(windowWidth: number, fontScale: number): boolean {
  const tile = (windowWidth - 2 * spacing.md - 2 * spacing.sm) / 3;
  return tile - 2 * spacing.xs >= WIDEST_WORD * fontScale;
}

/** The menu of the bottom bar's "+". Adding a statement is what the app runs on, so it is the one
 *  large card; the heading is small and grey, so it does not read as another choice. The icons are
 *  the ones the dashboard's Quick Actions card uses for the same actions.
 *  Design: docs/superpowers/specs/2026-12-29-phone-bottom-bar-design.md. */
export function QuickActionSheet({ visible, onClose, onImportStatement, onAddTransaction, onAddGoal, onAskFyn }: Props) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const tiles = tilesFit(width, fontScale);

  function pick(action: () => void) {
    onClose();
    action();
  }

  const icon = (name: string, color: string, backgroundColor: string) => (
    <View style={[styles.icon, { backgroundColor }]}>
      <Ionicons name={name as any} size={22} color={color} />
    </View>
  );
  const tile = (name: string, label: string, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={() => pick(onPress)}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }): StyleProp<ViewStyle> => [
        tiles ? styles.tile : styles.row,
        { backgroundColor: c.bg /* glass-exempt: a tile inside the glass sheet */, borderColor: c.border },
        pressed && styles.pressed,
      ]}
    >
      {icon(name, c.primary, c.border)}
      <Text maxFontSizeMultiplier={MAX_TEXT} style={[typography.labelM, tiles ? styles.tileText : styles.rowText, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );

  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
      {/* Glass over the dimmed app: the scrim stays, so the sheet reads as a lighter panel lifted
          off a darkened screen -- glassContrast.test.ts measures exactly this layering. */}
      <GlassSurface style={[styles.sheet, { maxHeight: height - insets.top - spacing.md }]}>
        {/* Scrolls only where very large text makes the choices taller than the screen. */}
        <ScrollView
          alwaysBounceVertical={false}
          contentContainerStyle={[styles.choices, { paddingBottom: insets.bottom + spacing.md }]}
        >
          <Text accessibilityRole="header" maxFontSizeMultiplier={MAX_TEXT} style={[typography.labelS, styles.title, { color: c.muted }]}>Quick actions</Text>
          <Pressable
            onPress={() => pick(onImportStatement)}
            accessibilityRole="button"
            accessibilityLabel="Import statement"
            accessibilityHint="PDF or CSV from your bank"
            style={({ pressed }) => [styles.main, { backgroundColor: c.primary }, pressed && styles.pressed]}
          >
            {icon('cloud-upload-outline', c.primary, c.onPrimary)}
            <View style={styles.rowText}>
              <Text maxFontSizeMultiplier={MAX_TEXT} style={[typography.cardTitle, { color: c.onPrimary }]}>Import statement</Text>
              <Text maxFontSizeMultiplier={MAX_TEXT} style={[typography.bodyS, { color: c.onPrimary }]}>PDF or CSV from your bank</Text>
            </View>
          </Pressable>
          <View style={tiles ? styles.tiles : styles.rows}>
            {tile('add-circle-outline', 'Add transaction', onAddTransaction)}
            {tile('flag-outline', 'Add goal', onAddGoal)}
            {onAskFyn ? tile('chatbubble-outline', 'Ask Fyn', onAskFyn) : null}
          </View>
        </ScrollView>
      </GlassSurface>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, overflow: 'hidden' },
  choices: { padding: spacing.md, gap: spacing.sm },
  title: { paddingHorizontal: 2, paddingBottom: 2 },
  main: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.xl },
  tiles: { flexDirection: 'row', gap: spacing.sm },
  rows: { gap: spacing.sm },
  tile: {
    flex: 1, alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md, paddingHorizontal: spacing.xs,
    borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.sm,
    borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  tileText: { textAlign: 'center' },
  rowText: { flex: 1 },
  pressed: { opacity: 0.7 },
});
