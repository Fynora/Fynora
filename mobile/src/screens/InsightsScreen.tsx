import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useNavigation, useRoute, useScrollToTop, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import Ionicons from '@expo/vector-icons/Ionicons';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { GlassScreen } from '../components/GlassScreen';
import { OptionPickerModal } from '../components/OptionPickerModal';
import { ConfidenceSection, useConfidence } from '../components/insights/ConfidenceSection';
import { HeadlineCard, HeadlineWaiting } from '../components/insights/HeadlineCard';
import { AddAnotherMonth, AskMonth, MoneyBack, SmallPayments, StoodOut } from '../components/insights/MonthSections';
import { StillToGoOut } from '../components/insights/StillToGoOut';
import { UploadNewsCard } from '../components/insights/UploadNewsCard';
import { useInsightsEvents } from '../components/insights/useInsightsEvents';
import type { VisitMemory } from '../components/insights/useWorthALook';
import { WithPeopleSection } from '../components/insights/WithPeopleSection';
import { WorthALook } from '../components/insights/WorthALook';
import { BIG_TEXT_MAX_SCALE } from '../components/moneyFlow/HeroText';
import {
  accountsApi, insightsApi, onboardingApi, recurringApi, reportsApi, usageApi, type InsightsPage, type RecurringItem,
} from '../api/endpoints';
import { withBypass } from '../lib/changeSync';
import { monthLabelLong, toLocalDateString } from '../lib/format';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { comingUp, paidRegularly } from '../lib/insightsFeed';
import { coveredLine } from '../lib/insightsPage';
import { deriveRefreshing } from '../lib/refreshingIndicator';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { trackNavigation } from '../lib/trackNavigation';
import type { AppTabParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { spacing, typography, useTheme } from '../theme';

/** How long a visit lasts before it counts as one: opening the tab by mistake is not using it. */
const DWELL_MS = 1500;
const pageKey = (month: string | null) => ['insights', 'page', month] as const;

/** The days the figures cover, which open how sure the categories are; and any days with no statement. */
function Covered({ page }: { page: InsightsPage }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const confidence = useConfidence();
  const { state, month, coveredFrom, coveredThrough, missingStatements } = page;
  const line = coveredFrom && coveredThrough ? coveredLine(coveredFrom, coveredThrough) : null;
  if (!line && !missingStatements) return null;
  const words = line && (state === 'FIRST' ? `${line} Accounts you have not added are not included.` : line);
  // The score is the newest month's; beside another month it would describe the wrong payments.
  const card = confidence?.month === month ? confidence : null;
  const text = [typography.bodyM, { color: c.mutedInk }];
  return (
    <View>
      {words && card ? (
        <Pressable
          onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
          accessibilityHint="Shows how sure the categories are" style={styles.covered}
        >
          <Text style={[text, styles.coveredWords]}>{words}</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={c.mutedInk} />
        </Pressable>
      ) : words ? <Text style={text}>{words}</Text> : null}
      {missingStatements ? <Text style={[typography.bodyM, words ? styles.missing : null, { color: c.ink }]}>{missingStatements}</Text> : null}
      {open && card ? <View style={styles.confidence}><ConfidenceSection {...card} /></View> : null}
    </View>
  );
}

/**
 * Insights (docs/superpowers/specs/2026-12-24-insights-redesign-design.md): one month in a sentence with its
 * reason, what is worth a second look, and what is still to go out. The server words and counts everything;
 * each section loads and fails by itself.
 */
export function InsightsScreen() {
  // Rows name real merchants and amounts -- same screenshot exposure Dashboard/Accounts guard against.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  // This IS the Tab.Navigator's navigation: Transactions and Import are direct navigates, a screen
  // in the More stack is navigate('More', { screen }).
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  // Set only when another screen sends the person to one month (Import's Done step).
  const params = useRoute<RouteProp<AppTabParamList, 'Insights'>>().params;

  // Null = the server's newest month, the list the dot on this tab counts.
  const [month, setMonth] = useState<string | null>(() => params?.month ?? null);
  // The tab stays mounted, so a later visit arrives as new params on this same screen: each
  // nonce is applied once, during render (React's "adjusting state when a prop changes").
  const [seenNonce, setSeenNonce] = useState(params?.nonce);
  // A month another screen sent is for that visit only. Set while it is still showing; cleared
  // when the person picks a month themselves (theirs stays, as any pick does).
  const [sentMonth, setSentMonth] = useState<string | undefined>(() => params?.month);
  if (params?.nonce !== undefined && params.nonce !== seenNonce) {
    setSeenNonce(params.nonce);
    if (params.month) {
      setMonth(params.month);
      setSentMonth(params.month);
    }
  }
  // Read on leaving, so the focus callback below can stay the same function for the whole visit.
  const sentMonthRef = useRef(sentMonth);
  useEffect(() => {
    sentMonthRef.current = sentMonth;
  }, [sentMonth]);
  // Leaving after a sent visit: back to the newest month, and the params cleared so nothing
  // re-applies them later.
  useFocusEffect(
    useCallback(() => () => {
      if (sentMonthRef.current === undefined) return;
      setMonth(null);
      setSentMonth(undefined);
      navigation.setParams({ month: undefined, nonce: undefined });
    }, [navigation]),
  );
  // One visit: what was marked done on it keeps its Undo, and each thing used is counted once. The tab stays
  // mounted, so leaving it is what ends a visit.
  const [visit, setVisit] = useState<{ number: number; rows: VisitMemory }>(() => ({ number: 0, rows: new Map() }));
  useFocusEffect(useCallback(() => () => setVisit((v) => ({ number: v.number + 1, rows: new Map() })), []));
  const track = useInsightsEvents(visit);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);

  const pageQ = useQuery({ queryKey: pageKey(month), queryFn: () => insightsApi.page(month ?? undefined), retry: false });
  const recurringQ = useQuery({ queryKey: ['recurring'], queryFn: () => recurringApi.list() });
  const monthsQ = useQuery({ queryKey: ['report-months'], queryFn: () => reportsApi.availableMonths() });
  const accountsQ = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const page = pageQ.data;
  const shownMonth = page?.month ?? month;

  const today = toLocalDateString(new Date());
  const recurring = useMemo(() => recurringQ.data ?? [], [recurringQ.data]);
  const upcoming = useMemo(() => comingUp(recurring, today), [recurring, today]);
  const regular = useMemo(() => paidRegularly(recurring), [recurring]);
  const latestStatementEnd = useMemo(() => {
    const ends = (accountsQ.data ?? [])
      .map((a) => a.lastStatementPeriodEnd)
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort();
    return ends.length > 0 ? ends[ends.length - 1] : null;
  }, [accountsQ.data]);

  const scrollRef = useRef<ScrollViewInstance>(null);
  // A second tap on the Insights tab scrolls this screen back to the top.
  useScrollToTop(scrollRef);

  // Getting-started checklist: "View insights" completes on a 1.5s dwell, not on mount, so a
  // bounced visit is not credited.
  const checklistQuery = useQuery({ queryKey: ['onboarding', 'checklist'], queryFn: onboardingApi.getChecklist });
  useEffect(() => {
    const item = checklistQuery.data?.items.find((i) => i.key === 'VIEW_INSIGHTS');
    if (!item || item.completed) return;
    const timer = setTimeout(() => {
      onboardingApi.completeChecklistItem('VIEW_INSIGHTS')
        .then(() => queryClient.invalidateQueries({ queryKey: ['onboarding'] }))
        .catch(() => {});
    }, DWELL_MS);
    return () => clearTimeout(timer);
  }, [checklistQuery.data, queryClient]);

  // Counts a look at this screen: once per focus, after the same dwell.
  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(() => {
        usageApi.recordView('insights').catch(() => {});
        track('INSIGHTS_OPENED');
      }, DWELL_MS);
      return () => clearTimeout(timer);
    }, [track]),
  );

  // "Not recurring": same optimistic shape as the Dashboard's identical mutation.
  const dismissRecurring = useMutation({
    mutationFn: (merchant: string) => recurringApi.dismiss(merchant),
    onMutate: async (merchant) => {
      await queryClient.cancelQueries({ queryKey: ['recurring'] });
      const previous = queryClient.getQueryData<RecurringItem[]>(['recurring']);
      queryClient.setQueryData<RecurringItem[]>(['recurring'], (items) => (items ?? []).filter((i) => i.merchant !== merchant));
      return { previous };
    },
    onSuccess: () => {
      hapticSuccess();
      // "Worth a look" may be asking what this payment is.
      void queryClient.invalidateQueries({ queryKey: ['ai-insights'] });
    },
    onError: (_err, _merchant, context) => {
      hapticError();
      if (context?.previous) queryClient.setQueryData(['recurring'], context.previous);
    },
  });

  function pickMonth(next: string) {
    // The newest month is the same as no pick, so the page and the dot on the tab keep one list.
    const newest = queryClient.getQueryData<InsightsPage>(pageKey(null))?.month === next;
    setMonth(newest ? null : next);
    setSentMonth(undefined);
  }

  function openImport() {
    track('INSIGHTS_IMPORT_TAPPED');
    trackNavigation('import-statement', 'contextual');
    navigation.navigate('Import');
  }

  // Not tracked: a person's page is not a navigation-taxonomy destination, and trackNavigation
  // drops anything outside it.
  function openPerson(personKey: string) {
    // initial: false keeps the More menu underneath when the tab was never opened: without it the
    // person is the stack's only screen, with no way back to the menu.
    navigation.navigate('More', { screen: 'Person', params: { personKey }, initial: false });
  }

  function refresh() {
    // withBypass: a pull is a read, not an edit -- it must not wait for the change stamp (lib/changeSync.ts).
    withBypass(() => {
      for (const key of [['insights'], ['recurring'], ['insight-acknowledgements'], ['report-months'], ['accounts'], ['people'],
        ['ai-insights'], ['dashboard-summary']]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    });
  }

  const refreshing = deriveRefreshing([pageQ, recurringQ], pageQ.isLoading || recurringQ.isLoading);
  const monthLong = shownMonth ? monthLabelLong(shownMonth) : '';
  const monthOptions = useMemo(() => [...(monthsQ.data ?? [])].reverse(), [monthsQ.data]);
  // Held back because the phone is offline, it would otherwise load for ever.
  const pageFailed = pageQ.isError || pageQ.fetchStatus === 'paused';

  return (
    <>
      <GlassScreen style={styles.glassRoot}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={padForTabBar(styles.content, tabBar)}
          scrollIndicatorInsets={{ bottom: tabBar }}
          refreshControl={<AppRefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={c.primary} />}
        >
          <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
            <View style={styles.headerText}>
              <Text accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.screenTitle, { color: c.ink }]}>Insights</Text>
              {shownMonth ? (
                <Pressable
                  onPress={() => setMonthPickerOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Change month, currently ${monthLong}`}
                  hitSlop={8}
                  style={styles.monthButton}
                >
                  <Text style={[typography.labelM, { color: c.mutedInk }]}>{monthLong}</Text>
                  <Ionicons name="chevron-down" size={14} color={c.mutedInk} />
                </Pressable>
              ) : null}
            </View>
            <Pressable
              onPress={() => { trackNavigation('settings', 'contextual'); navigation.navigate('More', { screen: 'Settings', initial: false }); }}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Settings"
            >
              <Ionicons name="settings-outline" size={22} color={c.ink} />
            </Pressable>
          </View>

          {page ? <Covered page={page} /> : null}
          {page
            ? <HeadlineCard page={page} onMonth={pickMonth} onImport={openImport} track={track} />
            : <HeadlineWaiting failed={pageFailed} onRetry={() => void pageQ.refetch()} />}
          {page ? <StoodOut facts={page.stoodOut} /> : null}
          <WorthALook key={`${visit.number}|${month ?? 'newest'}`} month={month} track={track} visit={visit.rows} onImport={openImport} />
          {page && page.state !== 'FIRST' ? <SmallPayments small={page.smallPayments} /> : null}
          <UploadNewsCard />
          {page ? <MoneyBack refunds={page.moneyBack} /> : null}
          {page?.month ? <AskMonth key={page.month} month={page.month} questions={page.questions} track={track} /> : null}
          <StillToGoOut
            status={recurringQ.data ? 'ready' : recurringQ.isError ? 'error' : 'loading'}
            upcoming={upcoming} regular={regular} today={today} latestStatementEnd={latestStatementEnd}
            onDismiss={(merchant) => dismissRecurring.mutate(merchant)} onRetry={() => void recurringQ.refetch()}
          />
          <WithPeopleSection onOpenPerson={(p) => openPerson(p.personKey)} />
          {page?.state === 'FIRST' && page.month ? <AddAnotherMonth month={page.month} today={today} onImport={openImport} /> : null}
        </ScrollView>
      </GlassScreen>
      <OptionPickerModal
        visible={monthPickerOpen}
        title="Month"
        options={monthOptions.map(monthLabelLong)}
        selected={monthLong}
        onSelect={(label) => {
          const picked = monthOptions.find((m) => monthLabelLong(m) === label);
          if (picked) pickMonth(picked);
          setMonthPickerOpen(false);
        }}
        onClose={() => setMonthPickerOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  // A section with nothing to say draws nothing, so the gap between cards belongs to the page.
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  headerText: { flex: 1, marginRight: spacing.sm },
  monthButton: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2, alignSelf: 'flex-start', minHeight: 28 },
  covered: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  coveredWords: { flexShrink: 1 },
  missing: { marginTop: spacing.xs },
  confidence: { marginTop: spacing.sm },
});
