import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, Pressable, StyleSheet, Text, type ScrollView } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { LoadFailed } from '../components/LoadFailed';
import { BIG_TEXT_MAX_SCALE } from '../components/moneyFlow/HeroText';
import { AccountsSkeleton } from '../components/skeletons/ScreenSkeletons';
import { FREE_ACCOUNT_LIMIT } from '../lib/billingStatus';
import { localDateKey } from '../lib/dashboardQuickSort';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { trackNavigation } from '../lib/trackNavigation';
import { useWhichBankPrompt } from '../lib/useWhichBankPrompt';
import type { AppTabParamList, MoreStackParamList } from '../navigation/types';
import { TabScrollView } from '../navigation/TabScroll';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { spacing, typography, useTheme } from '../theme';
import type { Account } from '../types';
import { AccountRows, type PressedRow } from './accounts/AccountRows';
import { AccountSheet, type Face } from './accounts/AccountSheet';
import { FirstAccount } from './accounts/FirstAccount';
import { NetWorthCard } from './accounts/NetWorthCard';
import { PlusOffer } from './accounts/PlusOffer';
import { ScreenNote } from './accounts/ScreenNote';
import { useAccountsScreen } from './accounts/useAccountsScreen';

/** Every account with its balance and the date that balance is from, and the net worth they make. One opens in a sheet. */
export function AccountsScreen() {
  // SEC-17 (docs/quality/bug-reports/2026-08-19-security-review-findings.md): balances and account numbers are on this screen.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const params = useRoute<RouteProp<MoreStackParamList, 'Accounts'>>().params;
  const data = useAccountsScreen();
  const { accounts, choose, close } = data;
  const whichBank = useWhichBankPrompt(accounts);
  /** What the sheet shows. It is open while an account is, or while this is one of its faces for adding. */
  const [face, setFace] = useState<Face>('details');
  const today = localDateKey(new Date());

  // The row the sheet was opened from, which a screen reader goes back to.
  const from = useRef<PressedRow>(null);
  const openAccount = useCallback((id: string, row: PressedRow = null, on: Face = 'details') => {
    from.current = row;
    setFace(on);
    choose(id);
  }, [choose]);
  const add = useCallback((how: 'add' | 'hand') => {
    from.current = null;
    setFace(how);
  }, []);
  const rowIsThere = data.deleted === null && !data.gone;
  const backToRow = useCallback(() => {
    const node = rowIsThere && navigation.isFocused() ? findNodeHandle(from.current) : null;
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  }, [navigation, rowIsThere]);

  // Asked for from another screen: once for each tap there.
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const asked = params?.accountId ? `${params.accountId} ${params.nonce}` : null;
  const [answered, setAnswered] = useState<string | null>(null);
  if (asked !== null && asked !== answered) {
    setAnswered(asked);
    setFace('details');
    choose(params!.accountId!);
  }
  useEffect(() => {
    from.current = null;
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [asked]);

  // Over another screen an open sheet would hide it.
  useEffect(() => navigation.addListener('blur', () => { setFace('details'); close(); }), [navigation, close]);

  const canAdd = accounts.length > 0;
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: canAdd ? () => (
        <Pressable onPress={() => add('add')} accessibilityRole="button" accessibilityLabel="Add account" style={styles.add}>
          <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, { color: c.primary }]}>Add account</Text>
        </Pressable>
      ) : undefined,
    });
  }, [navigation, c, canAdd, add]);

  const netWorth = accounts.length > 0 || data.holdings > 0 ? (
    <NetWorthCard
      accounts={accounts} summary={data.summary} holdings={data.holdings} failed={data.summaryFailed} today={today}
      onChoose={openAccount} onRetry={data.retry}
    />
  ) : null;

  return (
    <GlassScreen style={styles.grow}>
      <TabScrollView
        ref={scroller} testID="accounts-scroll"
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={data.refreshing} onRefresh={() => void data.refresh()} tintColor={c.primary} />}
      >
        <Text accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.screenTitle, { color: c.ink }]}>Accounts</Text>
        {data.full && accounts.length === FREE_ACCOUNT_LIMIT ? (
          <Text style={[typography.bodyM, styles.places, { color: c.mutedInk }]}>{`${FREE_ACCOUNT_LIMIT} of ${FREE_ACCOUNT_LIMIT} accounts on the Free plan`}</Text>
        ) : null}
        <ScreenNote deleted={data.deleted} gone={data.gone} />
        {data.stale ? <LoadFailed message="We couldn't refresh. Showing what was last loaded." onRetry={data.retry} /> : null}
        {data.status === 'loading' ? <AccountsSkeleton /> : null}
        {data.status === 'failed' ? <Card><LoadFailed message="We couldn't load your accounts." onRetry={data.retry} /></Card> : null}
        {netWorth}
        {data.status === 'ready' && accounts.length === 0 ? (
          <FirstAccount
            onImport={() => { trackNavigation('import-statement', 'contextual'); navigation.getParent<BottomTabNavigationProp<AppTabParamList>>()?.navigate('Import'); }}
            onByHand={() => add('hand')}
          />
        ) : null}
        <AccountRows
          accounts={accounts} today={today} asks={whichBank.shouldShow} onOpen={openAccount}
          onChooseBank={(account, row) => openAccount(account.id, row, 'bank')} onDontAsk={(account) => whichBank.markDone(account.id)}
        />
        <PlusOffer screen={data} onPlans={() => { trackNavigation('subscription', 'contextual'); navigation.navigate('Subscription'); }} />
      </TabScrollView>
      <AccountSheet
        screen={{ ...data, added }} face={face} onFace={setFace} asks={whichBank.shouldShow} onAnswered={whichBank.markDone} today={today}
        onClosed={backToRow}
      />
    </GlassScreen>
  );

  function added(account: Account) {
    data.added(account);
    // The answer may come after the person went to another screen, which the new account would open over.
    if (!navigation.isFocused()) close();
  }
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  content: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.md },
  add: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  places: { marginTop: -spacing.sm },
});
