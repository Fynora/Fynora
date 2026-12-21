import { act, renderHook } from '@testing-library/react-native';
import { onboardingApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useOnboardingStep } from './OnboardingStepContext';
import { FINISH_SETUP_ERROR, useFinishSetup } from './useFinishSetup';

jest.mock('../api/endpoints', () => ({ onboardingApi: { complete: jest.fn() } }));
jest.mock('../context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('./OnboardingStepContext', () => ({ useOnboardingStep: jest.fn() }));

describe('useFinishSetup', () => {
  const setLanding = jest.fn();
  const setOnboardingCompleted = jest.fn();
  beforeEach(() => {
    jest.mocked(useOnboardingStep).mockReturnValue({ setLanding } as never);
    jest.mocked(useAuth).mockReturnValue({ setOnboardingCompleted } as never);
  });

  it('finishes setup and leaves Import to open', async () => {
    jest.mocked(onboardingApi.complete).mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useFinishSetup());
    let done: boolean | undefined;
    await act(async () => { done = await result.current.finish('import'); });
    expect(done).toBe(true);
    expect(setLanding).toHaveBeenCalledWith('import');
    expect(setOnboardingCompleted).toHaveBeenCalledWith(true);
    expect(result.current.error).toBeNull();
  });

  it('says so, and changes nothing, when saving fails', async () => {
    jest.mocked(onboardingApi.complete).mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useFinishSetup());
    let done: boolean | undefined;
    await act(async () => { done = await result.current.finish('import'); });
    expect(done).toBe(false);
    expect(setLanding).not.toHaveBeenCalled();
    expect(setOnboardingCompleted).not.toHaveBeenCalled();
    expect(result.current.error).toBe(FINISH_SETUP_ERROR);
  });
});
