import { Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../theme';
import { useGlassSurfaceStyle } from './GlassSurface';

/** A round glass button in a screen's top row. */
export function RoundButton({ icon, label, onPress }: {
  icon: 'add' | 'search' | 'chatbubble-outline' | 'settings-outline'; label: string; onPress: () => void;
}) {
  const c = useTheme();
  const glass = useGlassSurfaceStyle();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.round, glass]}>
      <Ionicons name={icon} size={22} color={c.ink} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: {
    width: 44, height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center', justifyContent: 'center',
  },
});
