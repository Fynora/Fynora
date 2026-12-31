import { useEffect, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { AppTabs, MoreNavigator, Tabs } from './AppTabs';
import { TourTargetProvider, useOnTourTargetMoved, useTourTarget } from '../onboarding/TourTargetRegistry';
import { expectHaptics } from '../test/haptics';

// AppTabs calls useNavigation() directly (for the floating "+" button's QuickActionSheet) -- in
// the real app that resolves against RootNavigator.tsx's one NavigationContainer, but this file
// renders AppTabs in isolation with no NavigationContainer at all (Tab/Stack navigators are
// mocked below), so useNavigation() would otherwise throw. mockNavigate is asserted against by
// the new "floating + button" test further down.
const mockNavigate = jest.fn();
// Tabs brings the bar back when it is returned to from Ask Fyn.
const mockAddListener = jest.fn((_event: string, _run: () => void) => () => undefined);
// The Insights tab's dot reads this count (lib/useInsightsLookAtCount has its own tests); a fixed
// value here keeps the tab bar free of a query client.
let mockLookAtCount = 0;
jest.mock('../lib/useInsightsLookAtCount', () => ({ useInsightsLookAtCount: () => mockLookAtCount }));
const mockFyn = { on: false };
const mockOpenFyn = jest.fn();
jest.mock('../components/fyn/useFyn', () => ({ useFynOn: () => ({ on: mockFyn.on, known: true }), useOpenFyn: () => mockOpenFyn }));
const mockNotes = { on: false };
const mockOpenQuickNote = jest.fn();
jest.mock('../components/notes/useQuickNotes', () => ({
  useQuickNotesOn: () => ({ on: mockNotes.on, known: true, failed: false }), useOpenQuickNote: () => mockOpenQuickNote,
}));
// One object, as the real hook gives: a new one each render would subscribe again each time.
const mockNavigation = { navigate: (...a: unknown[]) => mockNavigate(...a), addListener: (e: string, run: () => void) => mockAddListener(e, run) };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  // The floating pill builds its navigate action with this, same as the library's own bar.
  CommonActions: { navigate: (name: string, params?: object) => ({ type: 'NAVIGATE', payload: { name, params } }) },
}));

// Same pre-existing ESM/native-stack gap RootNavigator.test.tsx's own mock comment documents --
// @react-navigation/bottom-tabs' published "main" is the same kind of unbuilt ESM file. Mocked
// here, scoped to this file, for the same reason.
jest.mock('@react-navigation/bottom-tabs', () => {
  const { Children, isValidElement, createContext } = require('react');
  return {
    BottomTabBarHeightCallbackContext: createContext(undefined),
    createBottomTabNavigator: () => ({
      // Builds the same state/descriptors the real navigator hands its `tabBar`, so the pill under
      // test renders each tab's real tabBarIcon (where tour registration lives) and the Import
      // tab's real tabBarButton (the "+"). Untyped on purpose: jest.mock's factory is hoisted
      // above imports, and an inline TS parameter type here confuses the "out-of-scope variable"
      // check with a false positive on the type name itself.
      Navigator: (props: any) => {
        const screens = Children.toArray(props.children).filter((child: any) => isValidElement(child));
        const routes = screens.map((child: any) => ({ key: `${child.props.name}-k`, name: child.props.name, params: undefined }));
        const descriptors = Object.fromEntries(screens.map((child: any, i: number) => [routes[i].key, {
          options: { ...(props.screenOptions ? props.screenOptions({ route: routes[i] }) : {}), ...(child.props.options ?? {}) },
        }]));
        const navigation = { emit: jest.fn(() => ({ defaultPrevented: false })), dispatch: jest.fn() };
        return props.tabBar({ state: { key: 'tabs-k', index: 0, routes }, descriptors, navigation, insets: { top: 0, bottom: 34, left: 0, right: 0 } });
      },
      Screen: () => null,
    }),
  };
});

/** Every screen on the More stack, with the title it was given. */
const mockStackTitles = new Map<string, string | undefined>();
/** How each of those screens is put on screen, when its options say. */
const mockStackPresentations = new Map<string, string | undefined>();
let mockStackOptions: { headerBackButtonDisplayMode?: string } | undefined;
jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children, screenOptions }: { children: ReactNode; screenOptions?: object }) => {
      mockStackOptions = screenOptions;
      return children;
    },
    // Only its title and how it is presented are recorded: the screens themselves have their own tests.
    Screen: ({ name, options }: { name: string; options?: { title?: string; presentation?: string } }) => {
      mockStackTitles.set(name, options?.title);
      mockStackPresentations.set(name, options?.presentation);
      return null;
    },
  }),
}));

jest.mock('../theme', () => ({
  useTheme: () => ({
    bg: '#fff', primary: '#000', card: '#fff', ink: '#000', border: '#ccc', muted: '#888', onPrimary: '#fff',
    // GlassScreen/GlassSurface (the tab-bar background and the tabs root) read these.
    glassTint: '#FFFFFF', glassAlpha: 0.72, glassEdge: 'rgba(255,255,255,0.85)',
  }),
  radius: { md: 8, lg: 12, xl: 16 },
  spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  // The floating pill reads these.
  typography: { caption: {}, labelS: {}, labelM: {}, cardTitle: {}, bodyS: {} },
  shadows: { card: [] },
}));

jest.mock('../lib/useKeyboardVisible', () => ({ useKeyboardVisible: () => false }));

// Every screen AppTabs mounts (directly or via MoreNavigator) is stubbed -- this test is about
// the tab-icon ref registration AppTabs itself owns, not any individual screen's rendering.
jest.mock('../screens/DashboardScreen', () => ({ DashboardScreen: () => null }));
jest.mock('../screens/LedgerScreen', () => ({ LedgerScreen: () => null }));
jest.mock('../screens/AccountsScreen', () => ({ AccountsScreen: () => null }));
jest.mock('../screens/StatementHistoryScreen', () => ({ StatementHistoryScreen: () => null }));
jest.mock('../screens/import/ImportScreen', () => ({ ImportScreen: () => null }));
jest.mock('../screens/MoreScreen', () => ({ MoreScreen: () => null }));
jest.mock('../screens/CategoryReviewScreen', () => ({ CategoryReviewScreen: () => null }));
jest.mock('../screens/MoneyReviewScreen', () => ({ MoneyReviewScreen: () => null }));
jest.mock('../screens/WhoIsThisScreen', () => ({ WhoIsThisScreen: () => null }));
jest.mock('../screens/PersonScreen', () => ({ PersonScreen: () => null }));
// Part 16 PR 4: EventScreen's settle sheet reads the real AuthContext (the user's name for the summary),
// which loads revenueCat.ts -> react-native-purchases (ESM-only under Jest). Stubbed for the same reason as PersonScreen.
jest.mock('../screens/EventScreen', () => ({ EventScreen: () => null }));
jest.mock('../screens/GmailReviewScreen', () => ({ GmailReviewScreen: () => null }));
jest.mock('../screens/AdvancedReportsScreen', () => ({ AdvancedReportsScreen: () => null }));
jest.mock('../screens/FynScreen', () => ({ FynScreen: () => null }));
jest.mock('../screens/BudgetsScreen', () => ({ BudgetsScreen: () => null }));
jest.mock('../screens/SubscriptionScreen', () => ({ SubscriptionScreen: () => null }));
jest.mock('../screens/GoalsScreen', () => ({ GoalsScreen: () => null }));
jest.mock('../screens/ReportsScreen', () => ({ ReportsScreen: () => null }));
jest.mock('../screens/InsightsScreen', () => ({ InsightsScreen: () => null }));
jest.mock('../screens/InvestmentsScreen', () => ({ InvestmentsScreen: () => null }));
jest.mock('../screens/ProfileScreen', () => ({ ProfileScreen: () => null }));
jest.mock('../screens/ReferralsScreen', () => ({ ReferralsScreen: () => null }));
jest.mock('../screens/PassScreen', () => ({ PassScreen: () => null }));
jest.mock('../screens/PassAnswerScreen', () => ({ PassAnswerScreen: () => null }));
jest.mock('../screens/SettingsScreen', () => ({ SettingsScreen: () => null }));
// Settings redesign: SettingsGeneralScreen and SettingsAccountScreen import the real
// AuthContext (for setOnboardingCompleted/logout), which imports revenueCat.ts, which imports
// react-native-purchases -- an ESM-only package Jest under Node 22 (this repo's CI runner) can't
// require as CommonJS. Stubbing every new screen here, same as every other screen above, avoids
// ever loading that chain in this file. Same pre-existing gap RootNavigator.test.tsx's own
// native-stack mock comment documents; SettingsGeneralScreen.test.tsx and
// SettingsAccountScreen.test.tsx already mock AuthContext directly for the same reason.
jest.mock('../screens/SettingsGeneralScreen', () => ({ SettingsGeneralScreen: () => null }));
jest.mock('../screens/SettingsSecurityScreen', () => ({ SettingsSecurityScreen: () => null }));
jest.mock('../screens/SettingsCategorizationScreen', () => ({ SettingsCategorizationScreen: () => null }));
jest.mock('../screens/SettingsDataScreen', () => ({ SettingsDataScreen: () => null }));
jest.mock('../screens/SettingsConnectedAppsScreen', () => ({ SettingsConnectedAppsScreen: () => null }));
jest.mock('../screens/SettingsBankSyncScreen', () => ({ SettingsBankSyncScreen: () => null }));
jest.mock('../screens/SettingsBankSyncConfirmScreen', () => ({ SettingsBankSyncConfirmScreen: () => null }));
jest.mock('../screens/SettingsAccountScreen', () => ({ SettingsAccountScreen: () => null }));
jest.mock('../screens/SupportTicketDetailScreen', () => ({ SupportTicketDetailScreen: () => null }));
jest.mock('../screens/SupportTicketsScreen', () => ({ SupportTicketsScreen: () => null }));
jest.mock('../screens/settings/VerifyEmailChangeScreen', () => ({ VerifyEmailChangeScreen: () => null }));

function TargetProbe({ tourKey }: { tourKey: string }) {
  const target = useTourTarget(tourKey);
  return <Text testID={`probe-${tourKey}`}>{target ? 'found' : 'missing'}</Text>;
}

describe('AppTabs tour target registration', () => {
  // Every tour step points at the bottom bar: the whole tab item for the four tabs, the "+" for import.
  it('registers all five tour targets on a real TourTargetProvider, without throwing', () => {
    const keys = ['home', 'transactions', 'import', 'insights', 'more'];
    render(
      <TourTargetProvider>
        <Tabs />
        {keys.map((key) => <TargetProbe key={key} tourKey={key} />)}
      </TourTargetProvider>
    );

    for (const key of keys) expect(screen.getByTestId(`probe-${key}`)).toHaveTextContent('found');
  });

  it('throws a clear error if rendered without a TourTargetProvider (this is why RootNavigator always wraps one)', () => {
    // console.error is expected here -- React logs the thrown error before this assertion sees it.
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Tabs />)).toThrow('useRegisterTourTarget must be used within TourTargetProvider');
    consoleErrorSpy.mockRestore();
  });
});

it('tells the tour when the open tab changes size, and only the open one', () => {
  const moved = jest.fn();
  const Listener = () => {
    const listen = useOnTourTargetMoved();
    useEffect(() => listen(moved), [listen]);
    return null;
  };
  render(<TourTargetProvider><Tabs /><Listener /></TourTargetProvider>);
  const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 80, height: 48 } } };
  fireEvent(screen.getByTestId('tab-Home'), 'layout', layout);
  expect(moved).toHaveBeenCalledTimes(1);
  fireEvent(screen.getByTestId('tab-More'), 'layout', layout);
  expect(moved).toHaveBeenCalledTimes(1);
});

// iOS names the next screen in the back button's hold-down list with the title of the screen under it, even one whose own
// header is hidden, and falls back to the route name: a person opened over Category review read
// "CategoryReview".
describe('More stack titles', () => {
  it('gives no page a route name run together', () => {
    render(<MoreNavigator />);
    expect(mockStackTitles.size).toBeGreaterThan(20);
    const runTogether = [...mockStackTitles].filter(([name, title]) => title === undefined && /[a-z][A-Z]/.test(name));
    expect(runTogether).toEqual([]);
    expect(mockStackTitles.get('CategoryReview')).toBe('Review categories');
  });
});

// "See all" on the typing screen and the "Your notes" card on Home both open it by this name.
it('keeps "Your notes" in More, as a page with no title of the phone\'s own', () => {
  mockStackTitles.clear();
  render(<MoreNavigator />);
  expect(mockStackTitles.has('Notes')).toBe(true);
  expect(mockStackTitles.get('Notes')).toBe('');
});

// "Open this faster" on the typing screen opens it by this name.
it('keeps the Back Tap page in More, as a page with no title of the phone\'s own', () => {
  mockStackTitles.clear();
  render(<MoreNavigator />);
  expect(mockStackTitles.has('QuickNoteShortcut')).toBe(true);
  expect(mockStackTitles.get('QuickNoteShortcut')).toBe('');
});

it('puts Ask Fyn and Quick note over the tabs, not in More', () => {
  mockStackTitles.clear();
  render(<MoreNavigator />);
  expect(mockStackTitles.has('Fyn')).toBe(false);
  expect(mockStackTitles.has('QuickNote')).toBe(false);
  mockStackTitles.clear();
  render(<AppTabs />);
  expect([...mockStackTitles]).toEqual([['Tabs', undefined], ['Fyn', 'Ask Fyn'], ['QuickNote', 'Quick note']]);
});

// The lock screen is drawn inside the app's own window. A screen the phone presents as a sheet or a
// full-screen modal sits in a window of its own, above the lock, where its contents stay readable and
// its buttons keep working while the app is locked.
it('opens no screen as a sheet of the phone, which the app lock could not cover', () => {
  mockStackPresentations.clear();
  render(<AppTabs />);
  render(<MoreNavigator />);
  expect(mockStackPresentations.size).toBeGreaterThan(20);
  const outsideTheLock = [...mockStackPresentations].filter(([, how]) => how !== undefined && how !== 'card');
  expect(outsideTheLock).toEqual([]);
});

it('shows only an arrow as the back button, not a second "More" above the bar', () => {
  render(<MoreNavigator />);
  expect(mockStackOptions?.headerBackButtonDisplayMode).toBe('minimal');
});

describe('AppTabs floating tab pill', () => {
  it('draws the tabs in the floating glass pill, "+" beside it', () => {
    render(
      <TourTargetProvider>
        <Tabs />
      </TourTargetProvider>
    );
    expect(screen.getByTestId('tab-pill-glass')).toBeTruthy();
    const order = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(order).toEqual(['Home', 'Transactions', 'Insights', 'More', 'Quick actions']);
  });
});

it('listens for the tabs coming back to the front and for them being covered, once each, so a bar sent away before Ask Fyn opened is there again', () => {
  mockAddListener.mockClear();
  const { rerender } = render(<TourTargetProvider><Tabs /></TourTargetProvider>);
  rerender(<TourTargetProvider><Tabs /></TourTargetProvider>);
  expect(mockAddListener.mock.calls.map(([event]) => event)).toEqual(['focus', 'blur']);
});

// Seen on an iPhone simulator: the quick-note link arrived while the quick-action sheet was open, and
// the sheet stayed over the typing screen that had opened behind it.
it('closes the quick-action sheet when another screen comes over the tabs', () => {
  mockAddListener.mockClear();
  render(<TourTargetProvider><Tabs /></TourTargetProvider>);
  fireEvent.press(screen.getByLabelText('Quick actions'));
  expect(screen.getByText('Import statement')).toBeTruthy();

  const leave = mockAddListener.mock.calls.find(([event]) => event === 'blur')![1];
  act(() => leave());

  expect(screen.queryByText('Import statement')).toBeNull();
});

describe('AppTabs floating + button', () => {
  beforeEach(() => mockNavigate.mockClear());

  it('opens the quick-action sheet and navigates on each row, closing after', () => {
    render(
      <TourTargetProvider>
        <Tabs />
      </TourTargetProvider>
    );

    fireEvent.press(screen.getByLabelText('Quick actions'));
    expect(screen.getByText('Import statement')).toBeTruthy();

    fireEvent.press(screen.getByText('Import statement'));
    expect(mockNavigate).toHaveBeenCalledWith('Import');
    // Sheet closes after a row is picked.
    expect(screen.queryByText('Import statement')).toBeNull();

    fireEvent.press(screen.getByLabelText('Quick actions'));
    fireEvent.press(screen.getByText('Add transaction'));
    expect(mockNavigate).toHaveBeenCalledWith('Home', { openAddTransaction: true, nonce: expect.any(Number) });

    fireEvent.press(screen.getByLabelText('Quick actions'));
    fireEvent.press(screen.getByText('Add goal'));
    expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'Goals', initial: false });
  });

  it('offers Ask Fyn while that is on', () => {
    mockFyn.on = true;
    render(<TourTargetProvider><Tabs /></TourTargetProvider>);
    fireEvent.press(screen.getByLabelText('Quick actions'));
    fireEvent.press(screen.getByText('Ask Fyn'));
    expect(mockOpenFyn).toHaveBeenCalledWith({ place: { screen: 'home' }, entry: 'fab' });
    mockFyn.on = false;
  });

  it('offers Quick note while that is on, and opens the typing screen', () => {
    mockNotes.on = true;
    mockOpenQuickNote.mockClear();
    render(<TourTargetProvider><Tabs /></TourTargetProvider>);
    fireEvent.press(screen.getByLabelText('Quick actions'));
    fireEvent.press(screen.getByText('Quick note'));
    expect(mockOpenQuickNote).toHaveBeenCalledTimes(1);
    // The sheet closes behind it.
    expect(screen.queryByText('Import statement')).toBeNull();
    mockNotes.on = false;
  });

  it('offers no Quick note while that is off', () => {
    render(<TourTargetProvider><Tabs /></TourTargetProvider>);
    fireEvent.press(screen.getByLabelText('Quick actions'));
    expect(screen.getByText('Add transaction')).toBeOnTheScreen();
    expect(screen.queryByText('Quick note')).toBeNull();
  });

  it('ticks once on "+", and not again for the row that opens a screen', () => {
    render(
      <TourTargetProvider>
        <Tabs />
      </TourTargetProvider>
    );
    fireEvent.press(screen.getByLabelText('Quick actions'));
    expectHaptics({ selection: 1 });
    fireEvent.press(screen.getByText('Import statement'));
    expectHaptics({ selection: 1 });
  });
});

describe('AppTabs Insights dot', () => {
  afterEach(() => { mockLookAtCount = 0; });

  function showTabs() {
    render(
      <TourTargetProvider>
        <Tabs />
      </TourTargetProvider>
    );
  }

  it('shows no dot and the plain label when nothing needs a look', () => {
    showTabs();
    expect(screen.queryByTestId('insights-tab-dot')).toBeNull();
    expect(screen.getByRole('button', { name: 'Insights' })).toBeTruthy();
  });

  it('shows a dot, and says so to a screen reader, while something needs a look', () => {
    mockLookAtCount = 2;
    showTabs();
    expect(screen.getByTestId('insights-tab-dot')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Insights, has things to look at' })).toBeTruthy();
  });
});
