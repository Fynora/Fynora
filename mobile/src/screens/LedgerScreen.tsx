import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, BackHandler, FlatList, StyleSheet, Text, View, type ListRenderItem, type NativeScrollEvent, type NativeSyntheticEvent, type TextInputInstance,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useNavigation, useRoute, useScrollToTop, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountsApi, onboardingApi, peopleApi, transactionsApi } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { useFynOn, useOpenFyn } from '../components/fyn/useFyn';
import { GlassScreen } from '../components/GlassScreen';
import { useToast } from '../context/ToastContext';
import { buildDayPieces, type DayPiece } from '../lib/ledgerRows';
import { narrows, periodName, up } from '../lib/ledgerView';
import { filterNames } from '../lib/ledgerWords';
import { payeeChip } from '../lib/payeePattern';
import { usePersonLabel } from '../lib/personLabel';
import { rupees, signedRupees } from '../lib/rupees';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { statementReach } from '../lib/statementReach';
import { trackNavigation } from '../lib/trackNavigation';
import { TabFlatList } from '../navigation/TabScroll';
import type { AppTabParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { spacing, typography, useTheme } from '../theme';
import type { Account } from '../types';
import { accountName, FilterChips } from './transactions/FilterChips';
import { FilterSheet, type FilterFace } from './transactions/FilterSheet';
import { ListFailed, ListLoading, MoreFailed, Nothing } from './transactions/ListStates';
import { PaymentDay } from './transactions/PaymentDay';
import { SummaryCard } from './transactions/SummaryCard';
import { PINNED_BAR_SHOWN_AFTER, PinnedBar, SearchRow, TitleRow } from './transactions/TitleBar';
import { useLedgerList } from './transactions/useLedgerList';
import { useLedgerTotals } from './transactions/useLedgerTotals';
import { useLedgerView } from './transactions/useLedgerView';
import { usePaymentWindows } from './transactions/usePaymentWindows';

const NO_ACCOUNTS: Account[] = [];
const NO_SHARES: Record<string, number> = {};

/** Every payment, what it adds up to, and the ways to narrow it. */
export function LedgerScreen() {
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const { showToast } = useToast();
  const fyn = useFynOn();
  const openFyn = useOpenFyn();
  const queryClient = useQueryClient();
  useReviewed();

  const ledger = useLedgerView(useRoute<RouteProp<AppTabParamList, 'Transactions'>>().params);
  const { view, filters, categories, arrived, seed, setPeriod, setFilter } = ledger;
  const list = useLedgerList(filters);
  const totals = useLedgerTotals(view, filters, list.rows, list.old);
  const { figures, dayTotals, everyPayment } = totals;
  const [sheet, setSheet] = useState<FilterFace | null>(null);

  const { data: accounts = NO_ACCOUNTS } = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  // An older server has no such call, and a failed one says nothing: the rows then show the amount alone.
  const { data: adjustments } = useQuery({ queryKey: ['people', 'spending-adjustments'], queryFn: () => peopleApi.spendingAdjustments(), retry: false });
  const others = adjustments?.sharedByBill ?? NO_SHARES;
  const { open, changeCategory, confirmDelete, add, deletingId, anyOpen, windows } = usePaymentWindows({
    rows: list.rows, accounts, categories, others, total: figures?.count, tabBar, onNearEnd: list.showMore,
  });
  // Under the payments' key, so an answer counts again.
  const { data: questions } = useQuery({
    queryKey: ['transactions', 'quick-sort-waiting'], queryFn: () => transactionsApi.quickSort(true), enabled: !view.payeeOf && !view.personOf, retry: false,
  });
  const waiting = questions ? questions.questions.length + questions.rest.questions : 0;

  const renamed = usePersonLabel(arrived?.payeeKey, arrived?.nonce ?? 0);
  const payeeName = renamed ? payeeChip(renamed, view.personOf ? 'both' : arrived?.incoming ? 'from' : 'to') : arrived?.label;
  const categoriesById = useMemo(() => new Map(categories?.map((own) => [own.id, own])), [categories]);
  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, accountName(a)])), [accounts]);
  const shownNames = filterNames(view, {
    payee: payeeName, category: view.categoryId && categoriesById.get(view.categoryId)?.name, account: view.accountId && accountNames.get(view.accountId),
  }).map((f) => f.name);

  // No payments at all: every payment was asked for and there is none. An empty list under a filter is not that.
  const none = !list.loading && !list.failed && list.rows.length === 0
    && (everyPayment === undefined ? !narrows(view) && view.period.kind === 'all' && !view.q : everyPayment === 0);
  const reach = none ? null : statementReach(view.period, accounts, view.accountId);

  // The day in words makes a screen left open over midnight write its headings again.
  const today = new Date().toDateString();
  const pieces = useMemo(() => buildDayPieces(list.rows, new Date(today)), [list.rows, today]);

  const listRef = useRef<FlatList<DayPiece>>(null);
  useScrollToTop(listRef);
  const toTop = (animated = true) => listRef.current?.scrollToOffset({ offset: 0, animated });
  const [barShown, setBarShown] = useState(false);
  // Something else was asked for from outside the list, by a link for one: it starts at its top.
  useEffect(() => { if (seed.version > 0) listRef.current?.scrollToOffset({ offset: 0, animated: false }); }, [seed.version]);

  // The search box was opened by hand, for this filling of it. Words put in it from elsewhere show it too.
  const [searching, setSearching] = useState<number | null>(null);
  const searchBox = useRef<TextInputInstance>(null);
  const searchOpen = !none && (searching === seed.version || !!view.q);
  function openSearch() {
    toTop();
    setSearching(seed.version);
    searchBox.current?.focus();
  }

  // Android's back button closes a search opened by hand, then goes up one period, as the card's own does. An open
  // sheet has its own back.
  const covered = anyOpen || sheet !== null;
  const { clearSearch } = ledger;
  const leavesSearch = !none && searching === seed.version;
  const back = useMemo(() => {
    if (covered) return undefined;
    if (leavesSearch) return clearSearch;
    const to = up(view.period)?.to;
    // It can be pressed far down the list, and the rows that come are others.
    return to && (() => { setPeriod(to); listRef.current?.scrollToOffset({ offset: 0, animated: false }); });
  }, [covered, leavesSearch, clearSearch, view.period, setPeriod]);
  useFocusEffect(useCallback(() => {
    if (!back) return undefined;
    const pressed = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => pressed.remove();
  }, [back]));

  const [pulled, setPulled] = useState(false);
  async function refresh() {
    setPulled(true);
    // What else the rows and the line above them are made from. Left out of the answer: the screen does without.
    for (const queryKey of [['accounts'], ['people', 'spending-adjustments'], ['transactions', 'quick-sort-waiting']]) {
      void queryClient.refetchQueries({ queryKey, exact: true, type: 'active' });
    }
    const worked = await Promise.all([list.refresh(), totals.refresh()]);
    setPulled(false);
    if (worked.includes(false)) showToast("We couldn't refresh. Showing what was last loaded.", undefined, 'error');
  }
  const toImport = () => { trackNavigation('import-statement', 'contextual'); navigation.navigate('Import'); };
  const toSort = () => { trackNavigation('review-categories', 'contextual'); navigation.navigate('More', { screen: 'CategoryReview', initial: false }); };

  const renderDay = useCallback<ListRenderItem<DayPiece>>(({ item }) => (
    <PaymentDay
      piece={item} total={dayTotals.get(item.date)} type={view.type} categories={categoriesById} accounts={accountNames} others={others}
      deletingId={deletingId} onOpen={open} onCategory={changeCategory} onDelete={confirmDelete}
    />
  ), [dayTotals, view.type, categoriesById, accountNames, others, deletingId, open, changeCategory, confirmDelete]);

  return (
    <GlassScreen style={styles.flex}>
      <TabFlatList
        ref={listRef} testID="ledger-list" data={pieces} keyExtractor={(piece) => piece.key} renderItem={renderDay}
        // Below the status bar: under it, the pull-to-refresh spinner sat behind the camera.
        style={{ marginTop: insets.top }}
        // An item is a piece of a day, up to 25 rows.
        initialNumToRender={4} windowSize={9} removeClippedSubviews
        onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => setBarShown(e.nativeEvent.contentOffset.y > PINNED_BAR_SHOWN_AFTER)} scrollEventThrottle={16}
        // The first tap on a result opens it while the keyboard is up; a scroll puts the keyboard away.
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        onEndReached={list.showMore} onEndReachedThreshold={0.4}
        refreshControl={<AppRefreshControl refreshing={pulled && !list.paused} onRefresh={() => void refresh()} tintColor={c.primary} />}
        contentContainerStyle={padForTabBar(styles.content, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}
        ListHeaderComponent={(
          <View style={styles.header}>
            {searchOpen ? (
              <SearchRow
                key={seed.version} initial={seed.text} focused={searching === seed.version} inputRef={searchBox}
                onTyping={() => setSearching(seed.version)} onSearch={ledger.setSearch} onCancel={ledger.clearSearch}
              />
            ) : <TitleRow onSearch={none ? undefined : openSearch} onAskFyn={fyn.on ? () => openFyn({ place: { screen: 'transactions' }, entry: 'header' }) : undefined} onAdd={add} />}
            {none ? null : (
              <>
                <SummaryCard
                  view={view} totals={totals} categories={categories} onPeriod={setPeriod} onOpenDates={() => setSheet('dates')}
                  onCategory={(categoryId) => setFilter({ categoryId })} onMoreCategories={() => setSheet('category')} onExplain={() => setSheet('counted')}
                />
                <FilterChips
                  view={view} categories={categories} accounts={accounts} waiting={waiting} payeeName={payeeName}
                  onFilter={setFilter} onClear={ledger.clearFilters} onOpen={setSheet} onSort={toSort}
                />
              </>
            )}
            {reach ? (
              <View style={styles.reach}>
                <Ionicons name="calendar-outline" size={15} color={reach.incomplete ? c.warningInk : c.mutedInk} />
                <Text style={[typography.bodyS, styles.flex, { color: reach.incomplete ? c.warningInk : c.mutedInk }]}>{reach.text}</Text>
              </View>
            ) : null}
          </View>
        )}
        ListEmptyComponent={list.loading ? <ListLoading /> : list.failed ? <ListFailed onRetry={list.retry} /> : (
          <Nothing
            view={view} accounts={accounts} everyPayment={everyPayment} onImport={toImport} onClearSearch={ledger.clearSearch} onShowEverything={ledger.showEverything}
          />
        )}
        ListFooterComponent={list.loadingMore ? <ActivityIndicator style={styles.more} color={c.primary} /> : list.moreFailed ? <MoreFailed onRetry={list.showMore} /> : undefined}
      />
      {none ? null : (
        <PinnedBar
          shown={barShown} topInset={insets.top} words={[periodName(view.period), ...shownNames, ...(view.q ? [`“${view.q}”`] : [])].join(', ')}
          total={figures && (view.type === 'INCOME' ? `${rupees(figures.received)} received` : `${signedRupees(figures.spending)} spent`)}
          onTop={() => toTop()} onSearch={openSearch}
        />
      )}
      <FilterSheet
        open={sheet} onClose={() => setSheet(null)} view={view} categories={categories} accounts={accounts} totals={totals} onFilter={setFilter} onPeriod={setPeriod}
      />
      {windows}
    </GlassScreen>
  );
}

/** "Review transactions" in getting started is done after a moment here, not on arrival: someone who leaves at
 *  once never looked. */
function useReviewed() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['onboarding', 'checklist'], queryFn: onboardingApi.getChecklist });
  const waiting = data?.items.some((i) => i.key === 'REVIEW_TRANSACTIONS' && !i.completed);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => {
      onboardingApi.completeChecklistItem('REVIEW_TRANSACTIONS')
        .then(() => queryClient.invalidateQueries({ queryKey: ['onboarding'] }))
        .catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [waiting, queryClient]);
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: spacing.ml, paddingBottom: spacing.xl },
  // Close together: the first payment belongs in the top half of the screen.
  header: { gap: 6 },
  reach: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.xs },
  more: { paddingVertical: spacing.md },
});
