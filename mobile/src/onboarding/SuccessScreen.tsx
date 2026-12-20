import { ScrollView, Text, View, StyleSheet } from 'react-native';
import { Button } from '../components/Button';
import { useTheme } from '../theme';
import { CHECKLIST_ITEMS } from './checklistItems';
import { GlassScreen } from '../components/GlassScreen';
import type { SetupLanding } from './OnboardingStepContext';

interface Props {
  /** With the screen to open next, or nothing for Home. */
  onDone: (landing?: SetupLanding) => void;
  error?: string | null;
}

// Every button finishes setup through onDone, which makes RootNavigator mount the tabs on Home.
// There is no navigator here to route within, so the two buttons that lead elsewhere say where, and
// useSetupLanding goes there once the tabs exist.
export function SuccessScreen({ onDone, error }: Props) {
  const c = useTheme();
  return (
    <GlassScreen style={styles.glassRoot}>
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={[styles.title, { color: c.ink }]}>You're ready to go 🚀</Text>
      <Text style={[styles.subtitle, { color: c.muted }]}>
        Import your first statement to get started. The more statements you add, the fuller your
        picture.
      </Text>
      <View style={styles.checklist}>
        <Text style={[styles.checklistTitle, { color: c.ink }]}>Next steps:</Text>
        {CHECKLIST_ITEMS.map((item) => (
          <Text key={item.key} style={{ color: c.muted, marginBottom: 4 }}>☐ {item.label}</Text>
        ))}
      </View>
      {error ? <Text style={[styles.error, { color: c.dangerInk }]}>{error}</Text> : null}
      <Button label="Import statement" onPress={() => onDone('import')} />
      <View style={{ height: 8 }} />
      <Button label="Add account" onPress={() => onDone('accounts')} variant="link" />
      <View style={{ height: 8 }} />
      <Button label="Go to Home" onPress={() => onDone()} variant="link" />
    </ScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  container: { flexGrow: 1, alignItems: 'center', padding: 24, justifyContent: 'center' },
  title: { fontSize: 26, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  subtitle: { fontSize: 14, textAlign: 'center', marginBottom: 20 },
  checklist: { alignSelf: 'stretch', marginBottom: 24 },
  checklistTitle: { fontWeight: '600', marginBottom: 8 },
  error: { fontSize: 13, textAlign: 'center', marginBottom: 16 },
});
