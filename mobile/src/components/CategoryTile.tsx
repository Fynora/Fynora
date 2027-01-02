import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { categoryTile, iconNameFor } from '../lib/categoryIcons';
import { useTheme } from '../theme';

/** A category's icon in its own colour, on a pale tile of it. Decorative: its name is always written or spoken beside it. */
export function CategoryTile({ icon, color, size = 34, onHero = false }: {
  icon: string; color: string; size?: number;
  /** On the dark card, which is dark in both themes. */
  onHero?: boolean;
}) {
  const c = useTheme();
  const { ink, tile } = categoryTile(color, onHero ? 'hero' : c);
  return (
    <View
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.tile, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: tile }]}
    >
      <Ionicons name={iconNameFor(icon)} size={size * 0.53} color={ink} />
    </View>
  );
}

const styles = StyleSheet.create({ tile: { alignItems: 'center', justifyContent: 'center' } });
