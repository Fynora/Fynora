import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassScreen } from '../components/GlassScreen';
import { SkeletonCard, SkeletonGroup } from '../components/skeletons/Skeletons';
import { useMoneyFlowDashboard } from '../lib/dashboardSwitch';
import { spacing } from '../theme';
import { ClassicDashboardScreen } from './ClassicDashboardScreen';
import { MoneyFlowScreen } from './MoneyFlowScreen';

/** The Home tab: the money flow dashboard, or the one before it while the server says so. */
export function DashboardScreen() {
  const which = useMoneyFlowDashboard();
  const insets = useSafeAreaInsets();
  if (which === 'new') return <MoneyFlowScreen />;
  if (which === 'classic') return <ClassicDashboardScreen />;
  // Shapes that could be either page, so neither is shown and then taken away.
  return (
    <GlassScreen style={[styles.waiting, { paddingTop: insets.top + spacing.xl }]}>
      <SkeletonGroup testID="dashboard-waiting">
        {[0, 1, 2].map((i) => <View key={i} style={styles.card}><SkeletonCard /></View>)}
      </SkeletonGroup>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  waiting: { flex: 1, paddingHorizontal: spacing.ml },
  card: { marginBottom: spacing.md },
});
