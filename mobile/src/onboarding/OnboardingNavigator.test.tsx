import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { OnboardingNavigator } from './OnboardingNavigator';
import { onboardingApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useOnboardingStep } from './OnboardingStepContext';

jest.mock('../api/endpoints', () => ({
  onboardingApi: {
    complete: jest.fn(),
    setFinancialFocus: jest.fn(),
  },
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: jest.fn(),
}));

jest.mock('./OnboardingStepContext', () => ({
  useOnboardingStep: jest.fn(),
}));

// Bug fix regression coverage: mobile counterpart of frontend/src/onboarding/OnboardingFlow.test.tsx
// -- see that file's own comment. None of this component's API calls had error handling before;
// a rejected complete()/setFinancialFocus() left an unhandled promise rejection and the pressed
// button silently did nothing.
describe('OnboardingNavigator', () => {
  let setStep: jest.Mock;
  let setOnboardingCompleted: jest.Mock;
  let setLanding: jest.Mock;

  beforeEach(() => {
    (onboardingApi.complete as jest.Mock).mockReset();
    (onboardingApi.setFinancialFocus as jest.Mock).mockReset();
    setStep = jest.fn();
    setOnboardingCompleted = jest.fn();
    setLanding = jest.fn();
    (useAuth as jest.Mock).mockReturnValue({ setOnboardingCompleted });
  });

  function renderAtStep(step: 'welcome' | 'focus' | 'tourIntro' | 'success') {
    (useOnboardingStep as jest.Mock).mockReturnValue({ step, setStep, landing: null, setLanding });
    render(<OnboardingNavigator />);
  }

  describe('tourIntro step', () => {
    it('scrolls, so its buttons can always be reached at large text sizes', () => {
      renderAtStep('tourIntro');
      for (const label of ['Start tour', 'Skip']) {
        let n: ReturnType<typeof screen.getByText> | null = screen.getByText(label);
        while (n && String(n.type) !== 'RCTScrollView') n = n.parent;
        expect(n).not.toBeNull();
      }
    });
  });

  describe('welcome step', () => {
    it('completes onboarding when Skip succeeds', async () => {
      (onboardingApi.complete as jest.Mock).mockResolvedValue(undefined);
      renderAtStep('welcome');

      fireEvent.press(screen.getByText('Skip for Now'));

      await waitFor(() => expect(setOnboardingCompleted).toHaveBeenCalledWith(true));
      expect(setLanding).toHaveBeenCalledWith(null);
      expect(screen.queryByText(/couldn't save that/i)).toBeNull();
    });

    it('shows an error and does not complete onboarding when Skip fails', async () => {
      (onboardingApi.complete as jest.Mock).mockRejectedValue(new Error('network error'));
      renderAtStep('welcome');

      fireEvent.press(screen.getByText('Skip for Now'));

      await waitFor(() => expect(screen.getByText(/couldn't save that/i)).toBeTruthy());
      expect(setOnboardingCompleted).not.toHaveBeenCalled();
      // Still there and pressable -- the whole point is that retrying works.
      expect(screen.getByText('Skip for Now')).toBeTruthy();
    });
  });

  // A second tap while the save was out sent it again, and nothing showed it was under way.
  describe('one save at a time', () => {
    it('sends setup finishing once for a double tap on the last screen', async () => {
      let release: () => void = () => {};
      (onboardingApi.complete as jest.Mock).mockReturnValue(new Promise<void>((r) => { release = r; }));
      renderAtStep('success');
      await act(async () => {
        fireEvent.press(screen.getByText('Add a statement'));
        fireEvent.press(screen.getByText('Add a statement'));
      });
      expect(onboardingApi.complete).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: /Add a statement/ })).toBeBusy();
      await act(async () => { release(); });
      await waitFor(() => expect(setOnboardingCompleted).toHaveBeenCalledTimes(1));
    });

    it('holds Start Setup while Skip for Now is saving', async () => {
      (onboardingApi.complete as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
      renderAtStep('welcome');
      await act(async () => { fireEvent.press(screen.getByText('Skip for Now')); });
      fireEvent.press(screen.getByText('Start Setup'));
      fireEvent.press(screen.getByText('Skip for Now'));
      expect(setStep).not.toHaveBeenCalled();
      expect(onboardingApi.complete).toHaveBeenCalledTimes(1);
    });

    it('sends the focus choice once for a double tap on Continue', async () => {
      let release: () => void = () => {};
      (onboardingApi.setFinancialFocus as jest.Mock).mockReturnValue(new Promise((r) => { release = () => r({}); }));
      renderAtStep('focus');
      await act(async () => {
        fireEvent.press(screen.getByText('Continue'));
        fireEvent.press(screen.getByText('Continue'));
      });
      expect(onboardingApi.setFinancialFocus).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: /Continue/ })).toBeBusy();
      await act(async () => { release(); });
      await waitFor(() => expect(setStep).toHaveBeenCalledTimes(1));
    });
  });

  describe('focus step', () => {
    it('advances to tourIntro when setFinancialFocus succeeds', async () => {
      (onboardingApi.setFinancialFocus as jest.Mock).mockResolvedValue({ onboardingCompleted: false, focusKeys: [] });
      renderAtStep('focus');

      fireEvent.press(screen.getByText('Continue'));

      await waitFor(() => expect(setStep).toHaveBeenCalledWith('tourIntro'));
    });

    it('shows an error and does not advance when setFinancialFocus fails', async () => {
      (onboardingApi.setFinancialFocus as jest.Mock).mockRejectedValue(new Error('network error'));
      renderAtStep('focus');

      fireEvent.press(screen.getByText('Continue'));

      await waitFor(() => expect(screen.getByText(/couldn't save that/i)).toBeTruthy());
      expect(setStep).not.toHaveBeenCalled();
    });
  });

  describe('success step', () => {
    it('completes onboarding when "Explore the app first" succeeds', async () => {
      (onboardingApi.complete as jest.Mock).mockResolvedValue(undefined);
      renderAtStep('success');

      fireEvent.press(screen.getByText('Explore the app first'));

      await waitFor(() => expect(setOnboardingCompleted).toHaveBeenCalledWith(true));
    });

    it('shows an error on the success screen when completion fails', async () => {
      (onboardingApi.complete as jest.Mock).mockRejectedValue(new Error('network error'));
      renderAtStep('success');

      fireEvent.press(screen.getByText('Explore the app first'));

      await waitFor(() => expect(screen.getByText(/couldn't save that/i)).toBeTruthy());
      expect(setOnboardingCompleted).not.toHaveBeenCalled();
    });
  });
});
