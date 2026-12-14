import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, spacing, typography, useTheme } from '../theme';

/**
 * An icon over a short label, in an even row of its siblings: the trip page's own actions, and the
 * settle sheet's. `primary` fills the tile as the screen's main action (the shared Button's colours);
 * `danger` tints it for a delete. A long label wraps to `lines` lines, then shrinks a little.
 */
export function ActionTile({ icon, label, onPress, disabled, danger, primary, lines = 1 }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
  lines?: 1 | 2;
}) {
  const c = useTheme();
  const tint = primary ? c.onPrimary : danger ? c.dangerInk : c.ink;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.tile,
        primary
          ? { backgroundColor: pressed ? c.primaryDark : c.primary, borderColor: c.primary }
          : { backgroundColor: pressed ? c.border : c.primaryLight, borderColor: c.border },
        disabled && styles.off,
      ]}>
      <Ionicons name={icon} size={20} color={tint} />
      <Text numberOfLines={lines} adjustsFontSizeToFit minimumFontScale={0.85}
        style={[typography.labelS, styles.label, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

/** The row the tiles share equally. */
export function ActionTiles({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  tile: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 64,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth,
  },
  label: { textAlign: 'center' },
  off: { opacity: 0.5 },
});
