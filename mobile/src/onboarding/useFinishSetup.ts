import { useCallback, useState } from 'react';
import { onboardingApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useOnboardingStep, type SetupLanding } from './OnboardingStepContext';

export const FINISH_SETUP_ERROR = "We couldn't save that. Please try again.";

/**
 * Marks setup done and, with `landing`, which screen to open once the tabs mount (useSetupLanding
 * opens it). Used by the last setup screen's buttons and by the tour's "Add a statement". A failed
 * request leaves the person where they are with `error` set, and resolves false, rather than
 * leaving an unhandled rejection that makes the button look dead.
 */
export function useFinishSetup() {
  const { setLanding } = useOnboardingStep();
  const { setOnboardingCompleted } = useAuth();
  const [error, setError] = useState<string | null>(null);

  const finish = useCallback(async (landing: SetupLanding | null): Promise<boolean> => {
    setError(null);
    try {
      await onboardingApi.complete();
      // Together with the flag below, which is what mounts the tabs: useSetupLanding then opens it.
      setLanding(landing);
      setOnboardingCompleted(true);
      return true;
    } catch {
      setError(FINISH_SETUP_ERROR);
      return false;
    }
  }, [setLanding, setOnboardingCompleted]);

  return { finish, error };
}
