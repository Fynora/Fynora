import { Pressable, ScrollView, Text, View, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { useReducedMotion, withSpring, withTiming } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { GlassScreen } from '../components/GlassScreen';
import { GlassSurface } from '../components/GlassSurface';
import { radius, spacing, typography, useTheme } from '../theme';
import { withAlpha } from '../theme/glass';
import type { SetupLanding } from './OnboardingStepContext';

interface Props {
  /** With the screen to open next, or nothing for Home. */
  onDone: (landing?: SetupLanding) => void;
  error?: string | null;
  /** Setup is being saved: the main button shows it, and no button can be pressed again. */
  saving?: boolean;
}

/** From here (the accessibility text sizes, as ImportScreen and MenuGroup use) each number sits above
 *  its step: beside it, the number's column left so little width that words broke in the middle. */
export const STACK_STEPS_FONT_SCALE = 1.6;

/** How adding a statement goes, in the order the person does it. */
export const IMPORT_STEPS = [
  "Download a PDF or CSV statement from your bank's app or website",
  'Tap Add a statement and choose the file',
  'Check the transactions before anything is saved',
] as const;

/**
 * The last setup screen, with one job: get the first statement added. The getting-started
 * checklist is not repeated here -- Home shows it, with real progress. "Add a statement" is the
 * same words as the tour's step 2, so the action has one name everywhere.
 *
 * Every button finishes setup through onDone, which makes RootNavigator mount the tabs on Home.
 * There is no navigator here to route within, so the buttons that lead elsewhere say where, and
 * useSetupLanding goes there once the tabs exist.
 */
export function SuccessScreen({ onDone, error, saving = false }: Props) {
  const c = useTheme();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const stacked = useWindowDimensions().fontScale >= STACK_STEPS_FONT_SCALE;

  // The check scales in once; with Reduce Motion it is simply there.
  const checkIn = () => {
    'worklet';
    return {
      initialValues: { opacity: reduced ? 1 : 0, transform: [{ scale: reduced ? 1 : 0.6 }] },
      animations: {
        opacity: withTiming(1, { duration: reduced ? 0 : 200 }),
        transform: [{ scale: reduced ? withTiming(1, { duration: 0 }) : withSpring(1, { damping: 11, stiffness: 180 }) }],
      },
    };
  };

  return (
    <GlassScreen style={styles.glassRoot}>
      {/* Scrolls, so large text can never push its buttons off the screen. The insets keep the
          first and last lines clear of the status bar and the home indicator once it does. */}
      <ScrollView
        testID="success-scroll"
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg },
        ]}
      >
        <Animated.View
          entering={checkIn}
          style={[styles.check, { backgroundColor: withAlpha(c.brass, 0.16), borderColor: withAlpha(c.brass, 0.35) }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Ionicons name="checkmark" size={32} color={c.brass} />
        </Animated.View>

        <Text accessibilityRole="header" style={[typography.screenTitle, styles.title, { color: c.ink }]}>
          You're all set
        </Text>
        <Text style={[typography.bodyM, styles.subtitle, { color: c.mutedInk }]}>
          Add one statement and Fynora fills in your spending, budgets and balances.
        </Text>

        <GlassSurface style={styles.card}>
          {IMPORT_STEPS.map((step, i) => (
            <View key={step} testID="import-step" style={[styles.step, stacked && styles.stepStacked]}>
              <View style={[styles.number, { backgroundColor: withAlpha(c.ink, 0.08) }]}>
                <Text style={[typography.labelS, { color: c.ink }]}>{i + 1}</Text>
              </View>
              <Text style={[typography.bodyM, styles.stepText, { color: c.ink }]}>{step}</Text>
            </View>
          ))}
        </GlassSurface>

        {error ? (
          <Text accessibilityRole="alert" style={[typography.bodyS, styles.error, { color: c.dangerInk }]}>{error}</Text>
        ) : null}

        <View style={styles.actions}>
          <Button label="Add a statement" onPress={() => onDone('import')} loading={saving} />
          {/* Each link gets its own 44 pt row: stacked closer, their touch areas overlapped. */}
          <View style={styles.linkRow}>
            <Button label="Explore the app first" onPress={() => onDone()} variant="link" disabled={saving} />
          </View>
          <Pressable
            onPress={() => onDone('accounts')}
            disabled={saving}
            accessibilityState={{ disabled: saving }}
            accessibilityRole="button"
            style={styles.linkRow}
          >
            <Text style={[typography.bodyS, styles.centred, { color: c.mutedInk }, saving && styles.held]}>Add an account instead</Text>
          </Pressable>
        </View>
      </ScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md },
  check: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  title: { textAlign: 'center' },
  subtitle: { textAlign: 'center', marginTop: -spacing.xs },
  card: { borderRadius: radius.xl, padding: spacing.md, gap: spacing.ms },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  // A minimum, not a fixed size: at the largest text sizes the digit outgrew a fixed circle and was cut.
  number: { minWidth: 26, minHeight: 26, paddingHorizontal: 6, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  stepStacked: { flexDirection: 'column', gap: spacing.xs },
  stepText: { flexShrink: 1 },
  centred: { textAlign: 'center' },
  held: { opacity: 0.4 },
  error: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: spacing.xs },
  linkRow: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
