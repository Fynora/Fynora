import { useState } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import { onboardingApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/Button';
import { useTheme } from '../theme';
import { useOnboardingStep, type SetupLanding } from './OnboardingStepContext';
import { WelcomeScreen } from './WelcomeScreen';
import { FinancialFocusScreen } from './FinancialFocusScreen';
import { SuccessScreen } from './SuccessScreen';
import { GlassScreen } from '../components/GlassScreen';
import { useMarkAppInteractive } from '../lib/observe';

const ERROR_MESSAGE = "We couldn't save that. Please try again.";

// Renders every onboarding step EXCEPT 'tour' -- RootNavigator intercepts that one directly and
// renders the real AppTabs plus TourOverlay on top instead, so the tour spotlights the live app
// rather than a copy of it (same design correction as frontend/src/components/ProtectedRoute.tsx;
// see that file's own comment). This component only ever sees 'welcome' | 'focus' | 'tourIntro' |
// 'success' in practice.
export function OnboardingNavigator() {
  // Expo Observe time to interactive, app-wide only: these steps are not navigator screens, so
  // there is no route to attach (see useMarkAppInteractive in src/lib/observe.ts).
  useMarkAppInteractive(true);
  const { step, setStep, setLanding } = useOnboardingStep();
  const { setOnboardingCompleted } = useAuth();
  const c = useTheme();
  // Bug fix: none of this flow's API calls (complete/setFinancialFocus) had any error handling --
  // a failed request just left an unhandled rejection, the button's press silently doing nothing.
  // A new user stranded on Welcome/Focus/Success by a transient network blip right after
  // registering had no way to tell what happened or that pressing again would help. Same fix as
  // web's OnboardingFlow.tsx (see that file's own comment); unlike web, nothing here needs
  // finishOnboarding to rethrow -- the screen a SuccessScreen button leads to is set only after
  // completion succeeds, so no caller has to tell success from failure the way web's
  // goThenNavigate does.
  const [error, setError] = useState<string | null>(null);

  async function finishOnboarding(landing: SetupLanding | null = null) {
    setError(null);
    try {
      await onboardingApi.complete();
      // Together with the flag below, which is what mounts the tabs: useSetupLanding then opens it.
      setLanding(landing);
      setOnboardingCompleted(true);
    } catch {
      setError(ERROR_MESSAGE);
    }
  }

  async function skipEverything() {
    await finishOnboarding();
  }

  async function submitFocusAndContinue(selected: string[]) {
    setError(null);
    try {
      await onboardingApi.setFinancialFocus(selected);
      setStep('tourIntro');
    } catch {
      setError(ERROR_MESSAGE);
    }
  }

  if (step === 'welcome') {
    return <WelcomeScreen onStart={() => setStep('focus')} onSkip={skipEverything} error={error} />;
  }
  if (step === 'focus') {
    return <FinancialFocusScreen onContinue={submitFocusAndContinue} error={error} />;
  }
  if (step === 'tourIntro') {
    return (
      <GlassScreen style={styles.container}>
        <Text style={[styles.title, { color: c.ink }]}>Let's take a quick tour</Text>
        <Text style={[styles.subtitle, { color: c.muted }]}>
          This short tour shows you Fynora&apos;s main features.
        </Text>
        <Button label="Start tour" onPress={() => setStep('tour')} />
        <View style={{ height: 8 }} />
        <Button label="Skip" onPress={() => setStep('success')} variant="link" />
      </GlassScreen>
    );
  }
  if (step === 'success') {
    return <SuccessScreen onDone={finishOnboarding} error={error} />;
  }
  // 'tour': never actually rendered by this component (RootNavigator intercepts it), but a
  // non-null fallback here is cheap insurance against a render racing a step change.
  return null;
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 8, textAlign: 'center' },
  subtitle: { fontSize: 14, textAlign: 'center', marginBottom: 24 },
});
