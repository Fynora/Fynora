import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { useGlassSurfaceStyle } from '../components/GlassSurface';
import { LoadFailed } from '../components/LoadFailed';
import { BIG_TEXT_MAX_SCALE } from '../components/moneyFlow/HeroText';
import { StatementGroupCardsSkeleton } from '../components/skeletons/ScreenSkeletons';
import { SkeletonGroup } from '../components/skeletons/Skeletons';
import { StatementRefreshBanner } from '../components/StatementRefreshBanner';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { matches } from '../lib/statementRows';
import { entriesInYear, type Entry } from '../lib/statementScreen';
import type { MoreStackParamList } from '../navigation/types';
import { TabScrollView } from '../navigation/TabScroll';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../theme';
import { AccountCard, type RowRef } from './statementHistory/AccountCard';
import { CoverBand } from './statementHistory/CoverBand';
import { StatementSheet } from './statementHistory/StatementSheet';
import { UnfinishedUploads } from './statementHistory/UnfinishedUploads';
import { useStatementActions } from './statementHistory/useStatementActions';
import { useStatementScreen } from './statementHistory/useStatementScreen';

const GONE = 'That statement is no longer here.';

/** Every imported statement by account, with the days they cover and the days none does. A statement or a gap opens in a sheet. */
export function StatementHistoryScreen() {
  // SEC-17: account numbers, balances and transactions are on this screen.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const glass = useGlassSurfaceStyle();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const openUploads = useRoute<RouteProp<MoreStackParamList, 'Statements'>>().params?.openUploads;
  const screen = useStatementScreen();
  const actions = useStatementActions({
    openId: screen.open?.kind === 'statement' ? screen.open.statement.id : null,
    onClose: screen.close,
    onGone: () => screen.setGone(true),
  });

  // Over another screen, or over the uploads a push is about, an open sheet would hide what was asked for.
  const { closeAll } = actions;
  const closeSheet = useRef(closeAll);
  useEffect(() => { closeSheet.current = closeAll; }, [closeAll]);
  useEffect(() => navigation.addListener('blur', () => closeSheet.current()), [navigation]);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (openUploads === undefined) return;
    closeSheet.current();
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [openUploads]);

  const { importStatement } = actions;
  const goImport = useRef(importStatement);
  useEffect(() => { goImport.current = importStatement; }, [importStatement]);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable onPress={() => goImport.current()} accessibilityRole="button" accessibilityLabel="Import a statement" style={styles.import}>
          <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, { color: c.primary }]}>Import</Text>
        </Pressable>
      ),
    });
  }, [navigation, c]);

  useEffect(() => {
    // Android says it from the live region.
    if (screen.gone && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(GONE);
  }, [screen.gone]);

  // The row the sheet was opened from, which a screen reader goes back to.
  const from = useRef<RowRef | null>(null);
  const { openStatement, openGap } = screen;
  function open(entry: Entry, row: RowRef) {
    from.current = row;
    // The search box would bring the keyboard back when the sheet closes.
    Keyboard.dismiss();
    if (entry.kind === 'gap') openGap(entry.gap);
    else openStatement(entry.statement.id);
  }
  const backToRow = useCallback(() => {
    const node = navigation.isFocused() ? findNodeHandle(from.current?.current ?? null) : null;
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  }, [navigation]);

  // On a small phone the keyboard would cover every result, so the search box goes to the top once it is up.
  const searchBox = useRef({ y: 0, focused: false });
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      if (searchBox.current.focused) scroller.current?.scrollTo({ y: searchBox.current.y - spacing.sm, animated: true });
    });
    return () => shown.remove();
  }, []);

  // Behind the typing: with years of statements the list takes longer to draw than a letter to type.
  const search = useDeferredValue(screen.search).trim();
  const searching = search !== '';
  const year = searching || screen.short ? null : screen.year;
  const cards = screen.rows
    .filter((row) => screen.account === null || row.group.accountId === screen.account)
    .map((row) => {
      const all = screen.entriesOf(row.group.accountId);
      const list = searching
        ? all.filter((e) => e.kind === 'statement' && matches(e.statement, e.group, search, screen.dates.get(e.statement.id) ?? null)).reverse()
        : year === null ? [...all].reverse() : entriesInYear(all, screen.dates, year);
      return { row, list };
    })
    .filter(({ list }) => list.length > 0);
  const chosen = screen.rows.find((r) => r.group.accountId === screen.account)?.group.accountName;
  const error = screen.open === null ? actions.failure?.message : undefined;

  let body: React.ReactElement;
  if (screen.status === 'loading') {
    body = <SkeletonGroup style={styles.parts}><StatementGroupCardsSkeleton /></SkeletonGroup>;
  } else if (screen.status === 'failed') {
    body = (
      <>
        <Card><LoadFailed message="We couldn't load your statements." onRetry={() => void screen.refresh()} /></Card>
        <UnfinishedUploads openedBy={openUploads} onUploadAnother={importStatement} />
      </>
    );
  } else {
    body = (
      <>
        <CoverBand screen={screen} onOpenGap={(gap) => { from.current = null; openGap(gap); }} onImport={importStatement} />
        <UnfinishedUploads openedBy={openUploads} onUploadAnother={importStatement} />
        {screen.groups.length > 0 ? (
          <View
            testID="search-box"
            onLayout={(e) => { searchBox.current.y = e.nativeEvent.layout.y; }}
            style={[styles.search, { borderColor: glass.borderColor, backgroundColor: glass.backgroundColor }]}
          >
            <Ionicons name="search" size={16} color={c.mutedInk} />
            <TextInput
              value={screen.search} onChangeText={screen.setSearch} placeholder="Search statements" placeholderTextColor={c.mutedInk}
              onFocus={() => { searchBox.current.focused = true; }} onBlur={() => { searchBox.current.focused = false; }}
              accessibilityLabel="Search statements" autoCorrect={false} autoCapitalize="none" returnKeyType="search" clearButtonMode="while-editing"
              style={[styles.grow, styles.input, searchFont(), { color: c.ink }]}
            />
          </View>
        ) : null}
        {screen.groups.length > 1 ? (
          <ScrollView
            horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityLabel="Accounts"
            style={styles.chipStrip} contentContainerStyle={styles.chips}
          >
            {[{ id: null, name: 'All' }, ...screen.groups.map((g) => ({ id: g.accountId, name: g.accountName }))].map(({ id, name }) => {
              const on = id === screen.account;
              return (
                <Pressable
                  key={id ?? 'all'} onPress={() => screen.setAccount(id)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  accessibilityLabel={id === null ? 'All accounts' : name} hitSlop={{ top: 4, bottom: 4 }}
                  style={[styles.chip, on ? { backgroundColor: c.primary, borderColor: c.primary } : glass]}
                >
                  <Text style={[typography.labelS, { color: on ? c.onPrimary : c.mutedInk }]}>{name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {cards.map(({ row, list }) => (
          <AccountCard key={row.group.accountId} row={row} entries={list} searching={searching} year={year} dates={screen.dates} onOpen={open} />
        ))}
        {cards.length === 0 && screen.groups.length > 0 ? (
          <Card style={styles.none}>
            <Text style={[typography.labelM, { color: c.ink }]}>
              {searching ? `${chosen ? `Nothing in ${chosen} matches` : 'Nothing matches'} "${search}"` : chosen ? `${chosen} has no statements in ${year}` : `Nothing to show for ${year}`}
            </Text>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>
              {searching ? 'Search looks at the month, bank, account and file name.' : 'The arrows above go to another year.'}
            </Text>
            {searching && chosen ? <Button label="Search every account" variant="secondary" onPress={() => screen.setAccount(null)} /> : null}
            {searching ? <Button label="Clear search" variant="secondary" onPress={screen.clear} /> : null}
          </Card>
        ) : null}
      </>
    );
  }

  return (
    <GlassScreen style={styles.grow}>
      <TabScrollView
        ref={scroller} testID="statement-history-scroll"
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        // A locked upload's password field (V379) needs room above the keyboard (iOS; Android resizes
        // the window), and "Add password" takes the first tap rather than only closing it.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<AppRefreshControl refreshing={screen.refreshing} onRefresh={() => void screen.refresh()} tintColor={c.primary} />}
      >
        <Text accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.screenTitle, { color: c.ink }]}>Statement History</Text>
        {screen.gone ? <Text accessibilityLiveRegion="polite" style={[typography.bodyM, { color: c.mutedInk }]}>{GONE}</Text> : null}
        {screen.stale ? <Text accessibilityLiveRegion="polite" style={[typography.bodyM, { color: c.mutedInk }]}>We couldn&apos;t refresh. Showing what was last loaded.</Text> : null}
        {error ? <Card><Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{error}</Text></Card> : null}
        {/* The banner has its own space below it, and is often not there at all. */}
        <View style={styles.banner}><StatementRefreshBanner /></View>
        {body}
      </TabScrollView>
      <StatementSheet screen={screen} actions={actions} onClosed={backToRow} />
    </GlassScreen>
  );
}

/**
 * bodyM for the search box. iOS reuses old text fields, and one that last drew a big animated number
 * keeps that number's 32 point line, which drops this placeholder to the bottom of the box. An
 * explicit line replaces it; bodyM's own 20 also sits low, so this is the font's natural 17.
 */
function searchFont() {
  const { fontFamily, fontWeight, fontSize } = typography.bodyM;
  return { fontFamily, fontWeight, fontSize, ...(Platform.OS === 'ios' ? { lineHeight: 17 } : null) };
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  content: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.md },
  parts: { gap: spacing.md },
  banner: { marginBottom: -spacing.md },
  import: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
  },
  input: { paddingVertical: spacing.sm, minHeight: 44 },
  chipStrip: { marginHorizontal: -spacing.md },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.md },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  none: { gap: spacing.sm },
});
