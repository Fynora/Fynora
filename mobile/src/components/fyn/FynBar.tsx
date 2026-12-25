import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useInsightsLookAtCount } from '../../lib/useInsightsLookAtCount';
import { spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';

/** The way into Ask Fyn on Home, with how much there is to check: the same count as the dot on Insights. */
export function FynBar({ onPress }: { onPress: () => void }) {
  const c = useTheme();
  const count = useInsightsLookAtCount();
  const words = count > 0 ? `${count} ${count === 1 ? 'thing' : 'things'} to check` : 'Your spending, budgets and balances';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Ask Fyn. ${words}`} style={styles.place}>
      <DashboardCard padding="compact" style={styles.bar}>
        <Ionicons name="chatbubble-outline" size={20} color={c.ink} />
        <View style={styles.words}>
          <Text style={[typography.labelM, { color: c.ink }]}>Ask Fyn</Text>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{words}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.mutedInk} />
      </DashboardCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  place: { marginTop: spacing.md },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 60, borderRadius: 30, paddingVertical: spacing.sm },
  words: { flex: 1 },
});
