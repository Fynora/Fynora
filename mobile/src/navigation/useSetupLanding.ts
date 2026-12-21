import { useCallback, useEffect } from 'react';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useOnboardingStep } from '../onboarding/OnboardingStepContext';
import { trackNavigation } from '../lib/trackNavigation';
import type { RootParamList } from './types';

/**
 * Opens the screen picked on the last setup screen ("Add a statement", "Add an account instead"). The tabs do
 * not exist yet when that button is pressed, so OnboardingNavigator leaves the choice in
 * OnboardingStepContext and this opens it once they do. The tabs mount on Home, so Home is what Back
 * returns to from Import; Accounts opens over the More menu, as it does from everywhere else.
 *
 * Call it BEFORE the deep-link hooks: effects run in call order, and a notification or shared file
 * the person tapped should end up on top of this.
 */
export function useSetupLanding(navigationRef: NavigationContainerRefWithCurrent<RootParamList>, ready: boolean) {
  const { landing, setLanding } = useOnboardingStep();

  const open = useCallback(() => {
    if (!ready || landing === null) return;
    if (!navigationRef.current || !navigationRef.isReady()) return;
    setLanding(null);
    if (landing === 'import') {
      trackNavigation('import-statement', 'contextual');
      navigationRef.navigate('Import');
    } else {
      trackNavigation('accounts', 'contextual');
      navigationRef.navigate('More', { screen: 'Accounts', initial: false });
    }
  }, [navigationRef, ready, landing, setLanding]);

  useEffect(open, [open]);

  // Also from NavigationContainer's onReady: isReady() can still be false when the effect first runs.
  return { onNavigationReady: open };
}
