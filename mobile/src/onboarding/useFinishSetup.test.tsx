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

  // A second tap while the first request is out sent a second one.
  it('sends one request while one is out, and says it is saving meanwhile', async () => {
    let release: () => void = () => {};
    jest.mocked(onboardingApi.complete).mockReturnValue(new Promise<void>((r) => { release = r; }) as never);
    const { result } = renderHook(() => useFinishSetup());
    let first: Promise<boolean> | undefined;
    let second: boolean | undefined;
    await act(async () => {
      first = result.current.finish('import');
      second = await result.current.finish('import');
    });
    expect(second).toBe(false);
    expect(result.current.saving).toBe(true);
    expect(onboardingApi.complete).toHaveBeenCalledTimes(1);
    await act(async () => { release(); await first; });
    expect(result.current.saving).toBe(false);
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
