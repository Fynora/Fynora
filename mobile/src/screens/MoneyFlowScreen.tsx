import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View, type ScrollViewInstance, type TextInstance,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { StatusBar } from 'expo-status-bar';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useIsFocused, useNavigation, useRoute, useScrollToTop, type RouteProp } from '@react-navigation/native';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountsApi, dashboardApi, entitlementsApi } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { FynBar } from '../components/fyn/FynBar';
import { useFynOn, useOpenFyn } from '../components/fyn/useFyn';
import { BrandMark } from '../components/BrandMark';
import { JourneyWidget } from '../components/dashboard/JourneyWidget';
import { GlassScreen } from '../components/GlassScreen';
import { GlassSurface } from '../components/GlassSurface';
import { FirstStatement } from '../components/moneyFlow/FirstStatement';
import { MoneyFlowHero } from '../components/moneyFlow/MoneyFlowHero';
import { BIG_TEXT_MAX_SCALE } from '../components/moneyFlow/HeroText';
import { MonthTransactions } from '../components/moneyFlow/MonthTransactions';
import { NeedsYou, NeedsYouButton, useNeedsYou } from '../components/moneyFlow/NeedsYou';
import { NoticeSlot } from '../components/moneyFlow/NoticeSlot';
import { TextLink } from '../components/moneyFlow/Section';
import { SixMonths } from '../components/moneyFlow/SixMonths';
import { TodayPart } from '../components/moneyFlow/TodayPart';
import { useDashboardLinks } from '../components/moneyFlow/useDashboardLinks';
import { useFirstStatement } from '../components/moneyFlow/useFirstStatement';
import { GiftLetter } from '../components/GiftLetter';
import { NotesCard } from '../components/notes/NotesCard';
import { NOTES_QUERY_KEY } from '../components/notes/useQuickNotes';
import { OfferPopup } from '../components/OfferPopup';
import { OptionPickerModal } from '../components/OptionPickerModal';
import { SkeletonCard, SkeletonGroup } from '../components/skeletons/Skeletons';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { withBypass } from '../lib/changeSync';
import { monthLabelLong, withSep } from '../lib/format';
import { addedSoFar } from '../lib/firstStatement';
import { headline, reachLine } from '../lib/moneyFlow';
import { useMarkInteractive } from '../lib/observe';
import { seeAllFilters } from '../lib/payeePattern';
import { visiblePlanCode } from '../lib/planDisplay';
import { usePrefetchAdjacentScreens } from '../lib/prefetchAdjacentScreens';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { trackNavigation, trackNavSearch } from '../lib/trackNavigation';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { useMoneyMonth } from '../lib/useMoneyMonth';
import type { AppTabParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';
import { fonts, shadows, spacing, typography, useTheme } from '../theme';
import type { QuickSortQuestion } from '../types';
import { AddTransactionSheet } from './AddTransactionSheet';

const NEWEST = 'Your newest month with payments';
/** Everything on the page that a pull asks for again. ['report'] covers each month and the chart. */
const ON_THE_PAGE = [['dashboard-summary'], ['report-months'], ['report'], ['transactions', 'month'], ['accounts'], ['budgets'], ['goals'],
  // Quick notes too: they are not part of the change stamp, so a pull is how a note from another phone arrives.
  ['import-jobs-recent'], ['import-sessions'], [...NOTES_QUERY_KEY]];

/** "10:42", with the day when it was not today. */
function clock(at: number): string {
  const then = new Date(at);
  const time = `${String(then.getHours()).padStart(2, '0')}:${String(then.getMinutes()).padStart(2, '0')}`;
  if (then.toDateString() === new Date().toDateString()) return time;
  return `${withSep(then.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))}, ${time}`;
}

/** One month's money flow, then where the customer stands today. The web app's copy is frontend/src/pages/Dashboard.tsx. */
export function MoneyFlowScreen() {
  // Balances are on this screen from the moment it opens, so it cannot be captured while it is.
  usePreventScreenCapture();
  usePrefetchAdjacentScreens();
  const c = useTheme();
  const largeText = useLargeFontScale();
  const insets = useSafeAreaInsets();
  const tabBar = useTabBarSpace();
  const scroll = useRef<ScrollViewInstance>(null);
  useScrollToTop(scroll);
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const route = useRoute<RouteProp<AppTabParamList, 'Home'>>();
  const go = useDashboardLinks();
  const fyn = useFynOn();
  const openFyn = useOpenFyn();
  const queryClient = useQueryClient();
  const { email } = useAuth();
  const { showToast } = useToast();

  const money = useMoneyMonth();
  const { month, reportingMonth, flow, status } = money;
  const { data: summary } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const needsYou = useNeedsYou(summary?.actions);
  const focused = useIsFocused();
  const isNew = !!summary && reportingMonth === null;
  const first = useFirstStatement(isNew, focused, summary?.statementCount ?? 0);
  useMarkInteractive(status !== 'loading' && (isNew ? first !== null : month === null || money.transactions.status !== 'loading'));

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [choosingMonth, setChoosingMonth] = useState(false);
  const [addingTransaction, setAddingTransaction] = useState(false);
  // The plus button's "Add Transaction" opens the sheet here. This tab stays mounted, so each ask carries a
  // number and is answered once; it is answered during render so no frame shows the page without the sheet.
  const [answeredAsk, setAnsweredAsk] = useState<number | null>(null);
  const ask = route.params;
  if (ask?.openAddTransaction && ask.nonce !== undefined && ask.nonce !== answeredAsk) {
    setAnsweredAsk(ask.nonce);
    setAddingTransaction(true);
  }

  const today = useRef<TextInstance>(null);
  const list = useRef<TextInstance>(null);
  const [todayAt, setTodayAt] = useState(0);
  const [listAt, setListAt] = useState(0);
  const [noticeAt, setNoticeAt] = useState(0);
  // The page runs under the phone's clock, so a part is brought to just below it.
  const bringUp = (to: number) => scroll.current?.scrollTo({ y: Math.max(0, to - insets.top - spacing.sm), animated: true });
  function jump(to: number, title: TextInstance | null) {
    bringUp(to);
    if (title) AccessibilityInfo.sendAccessibilityEvent(title, 'focus');
  }

  // The panel is dark in both themes, so the phone's clock turns light while the panel is behind it.
  const scrolled = useRef(0);
  const panel = useRef({ y: 0, height: 0 });
  const [clockOnPanel, setClockOnPanel] = useState(false);
  function placeClock() {
    const middle = scrolled.current + insets.top / 2;
    setClockOnPanel(middle >= panel.current.y && middle <= panel.current.y + panel.current.height);
  }

  const refreshing = useIsFetching({
    predicate: ({ queryKey }) => ON_THE_PAGE.some((key) => key.every((part, i) => part === queryKey[i])),
  }) > 0;
  function refresh() {
    // A pull is a read, not an edit, so it does not wait for the change stamp (lib/changeSync.ts).
    withBypass(() => { ON_THE_PAGE.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey })); });
  }

  // A screen reader is told what the month came to, however long it took to load. From here, and not from the
  // sentence: while a month loads there is no sentence, and the next one could not know it is an answer.
  const toSay = useRef<string | null>(null);
  useEffect(() => {
    if (!flow || flow.month !== toSay.current) return;
    toSay.current = null;
    AccessibilityInfo.announceForAccessibilityWithOptions(headline(flow), { queue: true });
  }, [flow]);

  function chooseMonth(next: string) {
    setSelectedKey(null);
    if (next === month) return;
    toSay.current = next;
    money.setMonth(next);
  }
  function seeAll(question: QuickSortQuestion) {
    trackNavigation('transactions', 'contextual');
    navigation.navigate('Transactions', { filters: seeAllFilters(question, Date.now()) });
  }

  // A new customer with nothing to stand on sees no empty "today". One whose accounts did not load is told so.
  const showToday = !isNew || (accounts.data ? accounts.data.length > 0 : accounts.isError);
  const reach = (flow && reachLine(flow.reach)) || (month !== null && month === reportingMonth && !summary?.reportingMonthIsCurrent ? NEWEST : '');
  const newestFirst = [...money.months].reverse();

  return (
    <>
      {/* Offline, the banner is under the clock instead, and leaves no room at the top here. */}
      {focused && clockOnPanel && insets.top > 0 ? <StatusBar style="light" animated /> : null}
      {/* The backdrop stays put while the page scrolls over it. */}
      <GlassScreen style={styles.screen}>
        {/* The keyboard is for the exit question's comment, the one field on this page: leave room to scroll it clear (iOS), and let "Send feedback" take the first tap. */}
        <TabScrollView ref={scroll} testID="dashboard-scroll" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
          contentContainerStyle={padForTabBar([styles.content, { paddingTop: insets.top + spacing.sm }], tabBar)}
          scrollIndicatorInsets={{ bottom: tabBar }}
          onScroll={(e) => { scrolled.current = e.nativeEvent.contentOffset.y; placeClock(); }} scrollEventThrottle={16}
          refreshControl={<AppRefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={c.primary} />}>
          <View style={styles.brand}>
            <BrandMark size={22} />
            <Text style={[styles.word, { color: c.ink }]}>FYNORA</Text>
            <PlanBadge />
            <View style={styles.tools}>
              {showToday && summary && (needsYou.rows !== null || needsYou.count > 0)
                ? <NeedsYouButton count={needsYou.count} onPress={() => jump(todayAt + listAt, list.current)} /> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Search transactions" onPress={() => {
                trackNavSearch();
                trackNavigation('transactions', 'search');
                // All of them: the tab keeps what an earlier visit narrowed it to.
                navigation.navigate('Transactions', { everything: Date.now() });
              }}>
                <GlassSurface testID="dashboard-search" style={[styles.search, Platform.OS === 'ios' && styles.searchShadow]}>
                  <Ionicons name="search-outline" size={20} color={c.ink} />
                </GlassSurface>
              </Pressable>
            </View>
          </View>

          <View testID="dashboard-title" style={[styles.title, largeText && styles.titleStacked]}>
            {month && money.months.length > 1 ? (
              <Pressable onPress={() => setChoosingMonth(true)} accessibilityRole="button"
                accessibilityLabel={`${monthLabelLong(month)}. Change month`} style={styles.month}>
                <Text maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.screenTitle, styles.monthName, { color: c.ink }]}>{monthLabelLong(month)}</Text>
                <Ionicons name="chevron-down" size={20} color={c.mutedInk} />
              </Pressable>
            ) : (
              <View style={styles.month}>
                <Text accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.screenTitle, styles.monthName, { color: c.ink }]}>{month ? monthLabelLong(month) : 'Your money'}</Text>
              </View>
            )}
            {showToday ? <TextLink label="Today" spokenLabel="Today's position" onPress={() => jump(todayAt, today.current)} /> : null}
          </View>
          <Text style={[typography.bodyM, styles.reach, { color: c.mutedInk }]}>{!isNew ? reach : first ? addedSoFar(first, summary?.statementCount ?? 0) : ''}</Text>

          {status === 'stale' && money.savedAt ? (
            <View style={[styles.stale, { borderColor: c.border }]}>
              <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.ink }]}>
                {`We couldn't refresh. Showing figures from ${clock(money.savedAt)}.`}
              </Text>
              <TextLink label="Try again" onPress={money.retry} />
            </View>
          ) : null}

          <View testID="dashboard-hero-place" onLayout={(e) => { panel.current = e.nativeEvent.layout; placeClock(); }}>
            {isNew ? (
              <FirstStatement card={first} />
            ) : (
              <MoneyFlowHero month={month} flow={flow} plain={money.plain} movers={money.movers} status={status} offline={money.offline} firstLoad={money.firstLoad}
                selectedKey={selectedKey} onSelect={setSelectedKey} onRetry={money.retry} toSort={summary?.categoryReviewTransactionCount ?? 0}
                onAskFyn={fyn.on ? (ask) => openFyn({ ask }) : undefined} />
            )}
          </View>
          {fyn.on && summary && !isNew ? <FynBar onPress={() => openFyn({ place: { screen: 'home', month: month ?? undefined } })} /> : null}

          <View testID="dashboard-notice-place" onLayout={(e) => setNoticeAt(e.nativeEvent.layout.y)}>
            <NoticeSlot accountEmail={email ?? null} limitedHistory={summary?.limitedHistory && !isNew ? summary : null}
              onOpenFull={go.categoryReview} onSeeAll={seeAll}
              onWriting={(formEnd) => scroll.current?.scrollResponderScrollNativeHandleToKeyboard(formEnd, spacing.md, true)}
              onSent={() => bringUp(noticeAt)} />
          </View>

          {/* Quick notes are not payments: their sum stands on its own here, outside every block that
              works out or shows a proven total, and draws nothing until there is a note. */}
          <NotesCard />

          {month && reportingMonth ? (
            <>
              <MonthTransactions month={month} {...money.transactions} />
              {/* Its answer is at the top of the page, off the screen by the time the chart is on it. */}
              <SixMonths newest={reportingMonth} month={month} onPick={(next) => { chooseMonth(next); bringUp(0); }} />
            </>
          ) : status === 'loading' ? <SkeletonGroup>{[0, 1].map((i) => <View key={i} style={styles.waiting}><SkeletonCard /></View>)}</SkeletonGroup> : null}

          {showToday ? (
            <View testID="today" onLayout={(e) => setTodayAt(e.nativeEvent.layout.y)}>
              <TodayPart summary={summary ?? null} failed={!summary && status === 'failed'} hasTransactions={!isNew} titleRef={today}
                needsYou={summary ? (
                  <View testID="needs-you" onLayout={(e) => setListAt(e.nativeEvent.layout.y)}>
                    <NeedsYou rows={needsYou.rows} count={needsYou.count} titleRef={list}
                      duplicates={summary.detectedDuplicates} duplicateCount={summary.duplicateTransactionCount} />
                  </View>
                ) : null} />
            </View>
          ) : null}
          <JourneyWidget onViewJourney={() => navigation.navigate('More', { screen: 'Journey', initial: false })} />
        </TabScrollView>
      </GlassScreen>

      {month ? (
        <OptionPickerModal visible={choosingMonth} title="Month" options={newestFirst.map(monthLabelLong)} selected={monthLabelLong(month)}
          onClose={() => setChoosingMonth(false)}
          onSelect={(name) => {
            setChoosingMonth(false);
            const next = newestFirst.find((m) => monthLabelLong(m) === name);
            if (next) chooseMonth(next);
          }} />
      ) : null}
      {addingTransaction ? (
        <AddTransactionSheet onClose={() => setAddingTransaction(false)} onSaved={() => {
          setAddingTransaction(false);
          showToast('Transaction added');
        }} />
      ) : null}
      {/* Announced once to a Free customer, and never on top of a sheet. */}
      <OfferPopup suppressed={addingTransaction || choosingMonth} />
      <GiftLetter suppressed={addingTransaction || choosingMonth} />
    </>
  );
}

function PlanBadge() {
  const c = useTheme();
  const { data } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine(), staleTime: 60_000 });
  const plan = visiblePlanCode(data?.planCode);
  if (plan !== 'PLUS' && plan !== 'PREMIUM') return null;
  const tones = plan === 'PLUS'
    ? { backgroundColor: c.planPlusBg, borderColor: c.planPlusBorder, color: c.planPlusText }
    : { backgroundColor: c.planPremiumBg, borderColor: 'transparent', color: c.planPremiumText };
  return (
    <View style={[styles.badge, { backgroundColor: tones.backgroundColor, borderColor: tones.borderColor }]}>
      <Text style={[styles.badgeText, { color: tones.color }]}>{plan}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.ml, paddingBottom: spacing.xl },
  brand: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  // The wordmark's own face at its own weight, as on every other FYNORA wordmark.
  word: { fontFamily: fonts.display, fontSize: 15, letterSpacing: 1.05 },
  badge: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 10.5, fontWeight: '700' },
  tools: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginLeft: 'auto' },
  search: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  searchShadow: { boxShadow: shadows.card },
  title: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.ms, marginTop: spacing.sm },
  titleStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  month: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, flexShrink: 1 },
  monthName: { flexShrink: 1 },
  reach: { marginBottom: spacing.ms },
  stale: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: spacing.md, paddingTop: spacing.ms, marginBottom: spacing.ms },
  waiting: { marginTop: spacing.md },
});
