import { ScrollView, Text, View, StyleSheet } from 'react-native';
import { Button } from '../components/Button';
import { spacing, useTheme } from '../theme';
import { GlassScreen } from '../components/GlassScreen';

interface Props {
  onStart: () => void;
  onSkip: () => void;
  error?: string | null;
  /** Skipping is being saved: neither button can be pressed meanwhile. */
  saving?: boolean;
}

export function WelcomeScreen({ onStart, onSkip, error, saving = false }: Props) {
  const c = useTheme();
  return (
    // Scrolls, like the other setup screens: at the largest text sizes the words alone are
    // taller than the screen, and "Start Setup" was pushed off it with no way to reach it.
    <GlassScreen style={styles.glassRoot}>
      <ScrollView contentContainerStyle={styles.container}>
      <Text style={[styles.title, { color: c.ink }]}>Welcome to Fynora 👋</Text>
      <Text style={[styles.subtitle, { color: c.muted }]}>
        Take control of your finances in one place. Track spending, create budgets, monitor
        goals, and understand where your money goes with powerful insights.
      </Text>
      {error ? <Text style={[styles.error, { color: c.dangerInk }]}>{error}</Text> : null}
      <Button label="Start Setup" onPress={onStart} disabled={saving} />
      <View style={{ height: spacing.sm }} />
      <Button label="Skip for Now" onPress={onSkip} variant="link" loading={saving} />
      </ScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  container: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 26, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  subtitle: { fontSize: 14, textAlign: 'center', marginBottom: 24 },
  error: { fontSize: 13, textAlign: 'center', marginBottom: 16 },
});
