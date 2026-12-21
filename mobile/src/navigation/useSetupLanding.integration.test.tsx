import { useEffect, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  BaseNavigationContainer, createNavigatorFactory, useNavigationBuilder, useNavigationContainerRef,
} from '@react-navigation/core';
import { StackRouter, TabRouter } from '@react-navigation/routers';
import { useSetupLanding } from './useSetupLanding';
import { OnboardingNavigator } from '../onboarding/OnboardingNavigator';
import { OnboardingStepProvider, useOnboardingStep } from '../onboarding/OnboardingStepContext';
import { onboardingApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { trackNavigation } from '../lib/trackNavigation';
import type { RootParamList } from './types';

// Same stand-in as useResetPasswordDeepLink.integration.test.tsx -- see the comment there.
jest.mock('decode-uri-component', () => (value: string) => decodeURIComponent(value), { virtual: true });
jest.mock('../api/endpoints', () => ({ onboardingApi: { complete: jest.fn(), setFinancialFocus: jest.fn() } }));
jest.mock('../context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));

// The real last setup screen, the real step provider and the real container and routers, so this
// covers the whole way from the button to the open screen: the tabs do not exist when it is pressed.
// The navigators themselves are stand-ins, as in useAppPathDeepLink.integration.test.tsx.
function TestTabs({ children }: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(TabRouter, { children, backBehavior: 'firstRoute' });
  return <NavigationContent>{descriptors[state.routes[state.index].key].render()}</NavigationContent>;
}
function TestStack({ children }: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children });
  return <NavigationContent>{descriptors[state.routes[state.index].key].render()}</NavigationContent>;
}
const Tabs = createNavigatorFactory(TestTabs)();
const MoreStack = createNavigatorFactory(TestStack)();
const Blank = () => <Text>screen</Text>;

function MoreNavigator() {
  return (
    <MoreStack.Navigator initialRouteName="MoreHome">
      <MoreStack.Screen name="MoreHome" component={Blank} />
      <MoreStack.Screen name="Accounts" component={Blank} />
    </MoreStack.Navigator>
  );
}

let navigationRef: ReturnType<typeof useNavigationContainerRef<RootParamList>>;
let goToLastStep: () => void;
const SHARED = { file: { uri: 'file:///s.pdf', name: 's.pdf', type: 'application/pdf' }, format: 'PDF' as const, nonce: 1 };

/** RootNavigator's own wiring, cut down: setup or the tabs, with a waiting shared file after ours. */
function Root({ sharedFile }: { sharedFile: boolean }) {
  navigationRef = useNavigationContainerRef<RootParamList>();
  const { onboardingCompleted } = useAuth();
  const { setStep } = useOnboardingStep();
  goToLastStep = () => setStep('success');
  const { onNavigationReady } = useSetupLanding(navigationRef, onboardingCompleted);
  useEffect(() => {
    if (sharedFile && onboardingCompleted) navigationRef.navigate('Import', { sharedFile: SHARED });
  }, [sharedFile, onboardingCompleted]);
  return (
    <BaseNavigationContainer ref={navigationRef} onReady={onNavigationReady}>
      {onboardingCompleted ? (
        <Tabs.Navigator>
          <Tabs.Screen name="Home" component={Blank} />
          <Tabs.Screen name="Import" component={Blank} />
          <Tabs.Screen name="More" component={MoreNavigator} />
        </Tabs.Navigator>
      ) : <OnboardingNavigator />}
    </BaseNavigationContainer>
  );
}

function App({ sharedFile = false }: { sharedFile?: boolean }) {
  const [auth, setAuth] = useState<{ token: string | null; onboardingCompleted: boolean }>({ token: 't', onboardingCompleted: false });
  jest.mocked(useAuth).mockReturnValue({
    ...auth, setOnboardingCompleted: (v: boolean) => setAuth((a) => ({ ...a, onboardingCompleted: v })),
  } as never);
  return <OnboardingStepProvider><Root sharedFile={sharedFile} /></OnboardingStepProvider>;
}

async function press(label: string) {
  act(() => goToLastStep());
  await act(async () => { fireEvent.press(screen.getByText(label)); });
}

const openTab = () => {
  const state = navigationRef.getRootState()!;
  return state.routes[state.index!];
};

describe('the last setup screen, against the real React Navigation container', () => {
  beforeEach(() => {
    jest.mocked(onboardingApi.complete).mockReset().mockResolvedValue(undefined as never);
    jest.mocked(trackNavigation).mockReset();
  });

  it('opens Import from "Add a statement", with Home to go back to', async () => {
    render(<App />);
    await press('Add a statement');

    expect(openTab().name).toBe('Import');
    expect(trackNavigation).toHaveBeenCalledTimes(1);
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
    act(() => navigationRef.goBack());
    expect(openTab().name).toBe('Home');
  });

  it('opens Accounts over the More menu from "Add an account instead"', async () => {
    render(<App />);
    await press('Add an account instead');

    expect(openTab().name).toBe('More');
    expect(openTab().state?.routes.map((r) => r.name)).toEqual(['MoreHome', 'Accounts']);
  });

  it('opens Home from "Explore the app first"', async () => {
    render(<App />);
    await press('Explore the app first');

    expect(openTab().name).toBe('Home');
    expect(trackNavigation).not.toHaveBeenCalled();
  });

  it('goes nowhere when saving fails, and the next button pressed decides', async () => {
    jest.mocked(onboardingApi.complete).mockRejectedValueOnce(new Error('offline'));
    render(<App />);
    await press('Add a statement');
    expect(screen.getByText(/couldn't save that/i)).toBeTruthy();

    await press('Explore the app first');
    expect(openTab().name).toBe('Home');
  });

  it('opens it once: a later visit elsewhere is not pulled back', async () => {
    render(<App />);
    await press('Add a statement');
    act(() => navigationRef.navigate('Home'));

    expect(openTab().name).toBe('Home');
  });

  it('keeps a shared file that was waiting for the tabs', async () => {
    render(<App sharedFile />);
    await press('Add a statement');

    expect(openTab().name).toBe('Import');
    expect(openTab().params).toEqual({ sharedFile: SHARED });
  });
});
