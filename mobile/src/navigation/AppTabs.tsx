import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type ViewInstance } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import Ionicons from '@expo/vector-icons/Ionicons';
import { QuickActionSheet } from '../components/dashboard/QuickActionSheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassScreen } from '../components/GlassScreen';
import { useRegisterTourTarget } from '../onboarding/TourTargetRegistry';
import { DashboardScreen } from '../screens/DashboardScreen';
import { LedgerScreen } from '../screens/LedgerScreen';
import { AccountsScreen } from '../screens/AccountsScreen';
import { StatementHistoryScreen } from '../screens/StatementHistoryScreen';
import { ImportScreen } from '../screens/import/ImportScreen';
import { MoreScreen } from '../screens/MoreScreen';
import { CategoryReviewScreen } from '../screens/CategoryReviewScreen';
import { MoneyReviewScreen } from '../screens/MoneyReviewScreen';
import { WhoIsThisScreen } from '../screens/WhoIsThisScreen';
import { PersonScreen } from '../screens/PersonScreen';
import { PeopleScreen } from '../screens/PeopleScreen';
import { EventsScreen } from '../screens/EventsScreen';
import { EventScreen } from '../screens/EventScreen';
import { GmailReviewScreen } from '../screens/GmailReviewScreen';
import { AdvancedReportsScreen } from '../screens/AdvancedReportsScreen';
import { useFynOn, useOpenFyn } from '../components/fyn/useFyn';
import { useOpenQuickNote, useQuickNotesOn } from '../components/notes/useQuickNotes';
import { FynScreen } from '../screens/FynScreen';
import { NotesScreen } from '../screens/NotesScreen';
import { QuickNoteShortcutScreen } from '../screens/QuickNoteShortcutScreen';
import { QuickNoteScreen } from '../screens/QuickNoteScreen';
import { BudgetsScreen } from '../screens/BudgetsScreen';
import { SubscriptionScreen } from '../screens/SubscriptionScreen';
import { GoalsScreen } from '../screens/GoalsScreen';
import { ReportsScreen } from '../screens/ReportsScreen';
import { InsightsScreen } from '../screens/InsightsScreen';
import { InvestmentsScreen } from '../screens/InvestmentsScreen';
import { FinancialMemoryScreen } from '../screens/FinancialMemoryScreen';
import { JourneyScreen } from '../screens/JourneyScreen';
import { WrappedScreen } from '../screens/WrappedScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { PassAnswerScreen } from '../screens/PassAnswerScreen';
import { PassScreen } from '../screens/PassScreen';
import { ReferralsScreen } from '../screens/ReferralsScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { SettingsGeneralScreen } from '../screens/SettingsGeneralScreen';
import { SettingsSecurityScreen } from '../screens/SettingsSecurityScreen';
import { SettingsCategorizationScreen } from '../screens/SettingsCategorizationScreen';
import { SettingsDataScreen } from '../screens/SettingsDataScreen';
import { SettingsConnectedAppsScreen } from '../screens/SettingsConnectedAppsScreen';
import { SettingsBankSyncScreen } from '../screens/SettingsBankSyncScreen';
import { SettingsBankSyncConfirmScreen } from '../screens/SettingsBankSyncConfirmScreen';
import { SettingsAccountScreen } from '../screens/SettingsAccountScreen';
import { SupportTicketDetailScreen } from '../screens/SupportTicketDetailScreen';
import { SupportTicketsScreen } from '../screens/SupportTicketsScreen';
import { VerifyEmailChangeScreen } from '../screens/settings/VerifyEmailChangeScreen';
import { useTheme } from '../theme';
import { hapticSelection } from '../lib/haptics';
import { trackNavigation } from '../lib/trackNavigation';
import { useInsightsLookAtCount } from '../lib/useInsightsLookAtCount';
import type { AppTabParamList, FynPlace, MoreStackParamList, OverTabsParamList } from './types';
import { FloatingTabBar } from './FloatingTabBar';
import { TabBarSpaceContext } from './useTabBarSpace';
import { showTabBar, TabBarScrollContext, useTabBarScrollState } from './useTabBarScroll';
import { tabIn } from './useOnTabLeft';
import { PLUS_SIZE, pillCoverHeight } from './tabBarLayout';

const Tab = createBottomTabNavigator<AppTabParamList>();
const MoreStack = createNativeStackNavigator<MoreStackParamList>();
const OverTabs = createNativeStackNavigator<OverTabsParamList>();

/** The tabs whose + menu gives Ask Fyn a first question that fits. */
const FYN_PLACE: Partial<Record<string, FynPlace>> = {
  Home: { screen: 'home' }, Transactions: { screen: 'transactions' }, Insights: { screen: 'insights' },
};

/** Exported for its test: the tab navigator mounts it as More. */
export function MoreNavigator() {
  const c = useTheme();
  return (
    <MoreStack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: c.bg /* glass-exempt: native-stack header; the mesh starts below it and its flat edge band meets this colour seamlessly */ },
        headerTintColor: c.ink,
        headerShadowVisible: false,
        // The arrow alone, as on Android: with its name, Back read "More" above the bar's own "More".
        headerBackButtonDisplayMode: 'minimal',
      }}
    >
      {/* Header hidden on the menu itself (it renders its own title), shown on pushed screens so
          there's a native back affordance. The title is still set: holding the
          next screen's back button lists it by title, and without one by route name, "MoreHome". The
          same goes for every header-hidden screen below: a person's page can open over any of them. */}
      <MoreStack.Screen name="MoreHome" component={MoreScreen} options={{ headerShown: false, title: 'More' }} />
      <MoreStack.Screen name="Accounts" component={AccountsScreen} options={{ title: '' }} />
      {/* Header hidden: the screen renders its own title, same as MoreHome above. */}
      <MoreStack.Screen name="CategoryReview" component={CategoryReviewScreen} options={{ headerShown: false, title: 'Review categories' }} />
      <MoreStack.Screen name="MoneyReview" component={MoneyReviewScreen} options={{ headerShown: false, title: 'Money not counted yet' }} />
      {/* Header shown: the screen renders no title of its own, and the header's back button is
          the way back to Reports mid-list (Done covers the end). */}
      <MoreStack.Screen name="WhoIsThis" component={WhoIsThisScreen} options={{ title: 'Tell us who' }} />
      <MoreStack.Screen name="Person" component={PersonScreen} options={{ title: '' }} />
      <MoreStack.Screen name="People" component={PeopleScreen} options={{ title: '' }} />
      <MoreStack.Screen name="Notes" component={NotesScreen} options={{ title: '' }} />
      <MoreStack.Screen name="QuickNoteShortcut" component={QuickNoteShortcutScreen} options={{ title: '' }} />
      <MoreStack.Screen name="Events" component={EventsScreen} options={{ title: '' }} />
      <MoreStack.Screen name="Event" component={EventScreen} options={{ title: '' }} />
      <MoreStack.Screen name="GmailReview" component={GmailReviewScreen} options={{ headerShown: false, title: 'Gmail receipts' }} />
      <MoreStack.Screen name="Statements" component={StatementHistoryScreen} options={{ title: '' }} />
      {/* Header shown, unlike CategoryReview above: these five render no title of their own
          and rely on it for both the screen name and the back button. A pushed screen with neither
          leaves an edge-swipe (iOS) or the hardware key (Android) as the only way back, which is
          nothing at all for a screen-reader user. */}
      <MoreStack.Screen name="Budgets" component={BudgetsScreen} />
      <MoreStack.Screen name="Subscription" component={SubscriptionScreen} />
      <MoreStack.Screen name="Reports" component={ReportsScreen} />
      <MoreStack.Screen name="AdvancedReports" component={AdvancedReportsScreen} options={{ headerShown: false, title: 'Advanced Reports' }} />
      {/* Header hidden: GoalsScreen already renders its own title/top-inset (from its own prior
          promotion to a top-level tab, #1306) -- same self-contained pattern as
          CategoryReview/GmailReview above, now that it has moved back here. */}
      <MoreStack.Screen name="Goals" component={GoalsScreen} options={{ headerShown: false }} />
      <MoreStack.Screen name="Investments" component={InvestmentsScreen} />
      <MoreStack.Screen name="FinancialMemory" component={FinancialMemoryScreen} options={{ title: 'Financial Memory' }} />
      <MoreStack.Screen name="Journey" component={JourneyScreen} options={{ title: 'Your journey' }} />
      <MoreStack.Screen name="Wrapped" component={WrappedScreen} options={{ title: 'Year in Review' }} />
      <MoreStack.Screen name="Profile" component={ProfileScreen} />
      <MoreStack.Screen name="Settings" component={SettingsScreen} />
      <MoreStack.Screen name="SettingsGeneral" component={SettingsGeneralScreen} options={{ title: 'General' }} />
      <MoreStack.Screen name="SettingsSecurity" component={SettingsSecurityScreen} options={{ title: 'Security' }} />
      <MoreStack.Screen name="SettingsCategorization" component={SettingsCategorizationScreen} options={{ title: 'Categorization' }} />
      <MoreStack.Screen name="SettingsData" component={SettingsDataScreen} options={{ title: 'Data' }} />
      <MoreStack.Screen name="SettingsConnectedApps" component={SettingsConnectedAppsScreen} options={{ title: 'Connected Apps' }} />
      <MoreStack.Screen name="SettingsBankSync" component={SettingsBankSyncScreen} options={{ title: 'Bank Sync' }} />
      <MoreStack.Screen name="SettingsBankSyncConfirm" component={SettingsBankSyncConfirmScreen} options={{ title: 'Confirm Account' }} />
      <MoreStack.Screen name="SettingsAccount" component={SettingsAccountScreen} options={{ title: 'Account' }} />
      {/* Header hidden, same as MoreHome/CategoryReview above:
          the screen renders its own large title to match the web/design-reference hero
          treatment. */}
      <MoreStack.Screen name="Referrals" component={ReferralsScreen} options={{ headerShown: false, title: 'Refer & Earn' }} />
      <MoreStack.Screen name="Pass" component={PassScreen} getId={({ params }) => params.passCode} options={{ title: '' }} />
      <MoreStack.Screen name="PassAnswer" component={PassAnswerScreen} options={{ title: '' }} />
      {/* Header hidden, same as MoreHome above: this screen renders its own
          full-screen AuthScreenLayout card, and it's reached via a deep link rather than a normal
          in-app push, so there's no prior screen for a native back button to imply. */}
      <MoreStack.Screen name="VerifyEmailChange" component={VerifyEmailChangeScreen} options={{ headerShown: false, title: 'Email change' }} />
      {/* Support, Help & Feedback v1, Phase 8. Reached only from Settings' "Help & Support"
          section (see SettingsScreen), not from this menu. SupportTickets renders its own title
          (with the New Ticket button beside it) -- same headerShown:false pattern as
          MoreHome/CategoryReview above. SupportTicketDetail renders neither a
          title nor a back affordance of its own, relying on the native header for both -- same
          pattern as Budgets/Subscription/Reports/Investments/Profile/Settings. */}
      <MoreStack.Screen name="SupportTickets" component={SupportTicketsScreen} options={{ headerShown: false, title: 'My Tickets' }} />
      <MoreStack.Screen name="SupportTicketDetail" component={SupportTicketDetailScreen} options={{ title: 'Support ticket' }} />
    </MoreStack.Navigator>
  );
}

const TAB_ICON: Record<keyof AppTabParamList, { active: string; inactive: string }> = {
  Home: { active: 'home', inactive: 'home-outline' },
  Transactions: { active: 'swap-horizontal', inactive: 'swap-horizontal-outline' },
  Import: { active: 'add-circle', inactive: 'add-circle-outline' },
  Insights: { active: 'stats-chart', inactive: 'stats-chart-outline' },
  More: { active: 'menu', inactive: 'menu-outline' },
};

function ImportFabButton({ onPress, register }: { onPress: () => void; register: (node: ViewInstance | null) => void }) {
  const c = useTheme();
  return (
    <View style={styles.fabWrap} pointerEvents="box-none">
      {/* A custom tabBarButton replaces this tab's entire rendering -- react-navigation still
          computes screenOptions.tabBarIcon internally (it's built into the `children` this
          function receives, per BottomTabItem.js) and would attach `registerImport`'s ref to
          THAT view, but since this component never renders the library's `children` prop, that
          element -- and its ref -- is never actually mounted. registerImport is called directly
          on this View instead, so the "import" tour step's target still exists to spotlight,
          once TourOverlay's own spotlight follow-up (see its file's doc comment) reads it. */}
      <View ref={register}>
        <Pressable
          onPress={() => { hapticSelection(); onPress(); }}
          style={[styles.fab, { backgroundColor: c.primary }]}
          accessibilityRole="button"
          accessibilityLabel="Quick actions"
        >
          <Ionicons name="add" size={28} color={c.onPrimary} />
        </Pressable>
      </View>
    </View>
  );
}

/** The tabs, with Ask Fyn and Quick note over them. */
export function AppTabs() {
  return (
    <OverTabs.Navigator screenOptions={{ headerShown: false }}>
      <OverTabs.Screen name="Tabs" component={Tabs} />
      <OverTabs.Screen name="Fyn" component={FynScreen} options={{ title: 'Ask Fyn' }} />
      {/* It rises from the bottom like a sheet, but it is an ordinary page of this stack and must stay
          one: a sheet presented by the phone (`presentation: 'modal'`) gets a window of its own above the
          lock screen, where the typed line stays readable while the app is locked. Seen on an iPhone
          simulator on 31 December 2026; AppTabs.test.tsx holds every screen to this. */}
      <OverTabs.Screen name="QuickNote" component={QuickNoteScreen} options={{ title: 'Quick note', animation: 'slide_from_bottom' }} />
    </OverTabs.Navigator>
  );
}

/** Exported for its test. */
export function Tabs() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  // This is the navigation of the stack above the tabs. Naming a tab with it works because RootNavigator lets a
  // navigation reach the navigators inside (navigationInChildEnabled).
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const [sheetVisible, setSheetVisible] = useState(false);
  const openTab = useRef<string>('Home');
  // A dot on Insights while its "To look at" list has anything in it.
  const insightsToLookAt = useInsightsLookAtCount();
  const fyn = useFynOn();
  const openFyn = useOpenFyn();
  const notes = useQuickNotesOn();
  const openQuickNote = useOpenQuickNote();
  // The "+" is the import step's tour target (tourSteps.ts). The four tabs register in
  // FloatingTabBar, around the whole tab item. Import's tabBarIcon is never rendered now that it
  // has a custom tabBarButton (see ImportFabButton's own comment), so this is attached directly
  // inside ImportFabButton.
  const registerImport = useRegisterTourTarget('import');
  // Where the pages' scroll has moved the bar. It is back up on every return from Ask Fyn, which
  // opens over the tabs; FloatingTabBar does the same for a change of page inside them.
  const scroll = useTabBarScrollState(insets.bottom);
  useEffect(() => navigation.addListener('focus', () => showTabBar(scroll)), [navigation, scroll]);
  // The quick-action sheet belongs to the tabs, and is drawn above every screen. When another screen
  // comes over the tabs (the quick-note link can do that with the sheet open) it would stay on top of
  // that screen, so it closes.
  useEffect(() => navigation.addListener('blur', () => setSheetVisible(false)), [navigation]);

  return (
    // GlassScreen, not a plain View: the mesh backdrop sits behind every tab. The tab bar is the
    // floating glass pill (FloatingTabBar); screens scroll under it and take their bottom room from
    // TabBarSpaceContext (useTabBarSpace), provided here because React context reaches screens
    // inside both navigators. Design: docs/superpowers/specs/2026-12-29-phone-bottom-bar-design.md.
    <GlassScreen style={styles.flexFill}>
      <TabBarSpaceContext.Provider value={pillCoverHeight(insets.bottom)}>
      <TabBarScrollContext.Provider value={scroll}>
      <Tab.Navigator
        tabBar={(props) => <FloatingTabBar {...props} />}
        screenListeners={{ state: (e) => { openTab.current = tabIn(e.data.state); } }}
        screenOptions={({ route }) => ({
          headerShown: false,
          // On the open tab's filled shape (FloatingTabBar).
          tabBarActiveTintColor: c.onPrimary,
          tabBarInactiveTintColor: c.muted,
          tabBarIcon: ({ focused, color, size }) => {
            const icons = TAB_ICON[route.name];
            return (
              <View>
                <Ionicons name={(focused ? icons.active : icons.inactive) as any} size={size} color={color} />
                {route.name === 'Insights' && insightsToLookAt > 0 ? (
                  <View testID="insights-tab-dot" style={[styles.dot, { backgroundColor: c.danger, borderColor: focused ? c.primary : c.bg }]} />
                ) : null}
              </View>
            );
          },
        })}
      >
        <Tab.Screen
          name="Home"
          component={DashboardScreen}
          listeners={{ tabPress: () => trackNavigation("home", "tab") }}
        />
        <Tab.Screen
          name="Transactions"
          component={LedgerScreen}
          listeners={{ tabPress: () => trackNavigation("transactions", "tab") }}
        />
        {/* Icon/label hidden -- ImportFabButton renders the actual floating "+" affordance. The
            route itself stays: QuickActionSheet's "Import Statement" row still navigates here,
            same destination as before, just no longer reachable by tapping a plain tab icon. */}
        {/* No trackNavigation on the FAB itself: it opens QuickActionSheet and does NOT navigate
            to Import. Recording a destination here would count an import-statement open on every
            FAB tap, including the taps where the user then picks Add Transaction, picks Add Goal,
            or dismisses the sheet -- inflating exactly the baseline these counters exist to
            establish. The tracking lives on the sheet's own callbacks, where the destination is
            actually known. */}
        <Tab.Screen
          name="Import"
          component={ImportScreen}
          options={{ tabBarButton: () => <ImportFabButton onPress={() => setSheetVisible(true)} register={registerImport} /> }}
        />
        <Tab.Screen
          name="Insights"
          component={InsightsScreen}
          listeners={{ tabPress: () => trackNavigation("insights", "tab") }}
          options={insightsToLookAt > 0 ? { tabBarAccessibilityLabel: 'Insights, has things to look at' } : undefined}
        />
        <Tab.Screen name="More" component={MoreNavigator} />
      </Tab.Navigator>
      </TabBarScrollContext.Provider>
      </TabBarSpaceContext.Provider>
      <QuickActionSheet
        visible={sheetVisible}
        onClose={() => setSheetVisible(false)}
        onImportStatement={() => { trackNavigation('import-statement', 'fab'); navigation.navigate('Import'); }}
        // Add Transaction opens a modal on Home rather than travelling to a taxonomy destination,
        // so there is no destination to record -- counting it as a `home` open would inflate Home
        // with events that are not navigation at all.
        onAddTransaction={() => navigation.navigate('Home', { openAddTransaction: true, nonce: Date.now() })}
        onAddGoal={() => { trackNavigation('goals', 'fab'); navigation.navigate('More', { screen: 'Goals', initial: false }); }}
        onAskFyn={fyn.on ? () => openFyn({ place: FYN_PLACE[openTab.current], entry: 'fab' }) : undefined}
        onQuickNote={notes.on ? openQuickNote : undefined}
      />
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  flexFill: { flex: 1 },
  fabWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // Top-right of the icon, ringed in the page colour so it reads on the glass pill.
  dot: { position: 'absolute', top: -1, right: -3, width: 9, height: 9, borderRadius: 4.5, borderWidth: 1.5 },
  // A filled circle beside the pill; its shadow is on the view around it (FloatingTabBar).
  fab: { width: PLUS_SIZE, height: PLUS_SIZE, borderRadius: PLUS_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
});
