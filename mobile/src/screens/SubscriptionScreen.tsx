import { useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountsApi, billingApi } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { PaymentHistory } from '../components/billing/PaymentHistory';
import { PlusOffer } from '../components/billing/PlusOffer';
import { BandButton, StatusBand } from '../components/billing/StatusBand';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { PlusOpening } from '../components/PlusOpening';
import { SkeletonCard } from '../components/skeletons/Skeletons';
import { toUserMessage } from '../lib/apiError';
import { AppAlert } from '../lib/appAlert';
import { billingStatus, isAhead, isStore, longDay } from '../lib/billingStatus';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { IOS_PURCHASES_ENABLED } from '../lib/iosPurchases';
import { reportHandledError, reportTransportFailure, requestStartedAt } from '../lib/monitoring';
import { visiblePlanName } from '../lib/planDisplay';
import { restorePurchases } from '../lib/revenueCat';
import { trackNavigation } from '../lib/trackNavigation';
import { usePlanPurchase } from '../lib/usePlanPurchase';
import { useSingleFlight } from '../lib/useSingleFlight';
import { openWebUrl, webUrl } from '../lib/webUrl';
import type { MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';
import { spacing, typography, useTheme } from '../theme';

const IOS_MANAGE_SUBSCRIPTIONS_URL = 'itms-apps://apps.apple.com/account/subscriptions';
const ANDROID_MANAGE_SUBSCRIPTIONS_URL = 'https://play.google.com/store/account/subscriptions';
/** While the server is about to change the plan by itself: one that ended, or a payment not confirmed yet. */
const RECHECK_MS = 30_000;

/** The server has no current plan to show: a cancelled plan has reached its end and the hourly job has
 *  not yet moved the account to Free. */
const planEnded = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 404;

type Doing = 'pause' | 'resume' | 'restore';

/**
 * The plan, what can be done about it, and what was paid. The phone's version of the web's Billing page
 * (frontend/src/pages/Billing.tsx, 24 December 2026 redesign), with the same sentences and order.
 *
 * What the phone does differently follows from who takes the money:
 * - Buying here is through the phone's own store, monthly only, and only for someone with no billing
 *   elsewhere: the server's guard against two paid plans relies on this screen not offering a second one.
 * - A plan bought in a store is changed and cancelled there. Neither store lets an app do it.
 * - A plan bought on the website can be paused and resumed here, because that creates no subscription and
 *   moves none between providers. Its card, a plan change and a cancellation are on the website. On an
 *   iPhone that link comes first, as the careful reading of App Review's rules for a plan not sold by Apple.
 */
export function SubscriptionScreen() {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const queryClient = useQueryClient();
  const singleFlight = useSingleFlight();
  const [doing, setDoing] = useState<Doing | null>(null);
  // Shown beside the button that failed, so it is on screen wherever the page is scrolled to.
  const [failure, setFailure] = useState<{ at: 'band' | 'manage' | 'restore'; text: string } | null>(null);
  const [restored, setRestored] = useState(false);
  /** The full-screen moment after paying for Plus. */
  const [opening, setOpening] = useState(false);

  const purchase = usePlanPurchase({
    onPaid: (planCode) => { if (planCode === 'PLUS') setOpening(true); },
    onNotConfirmed: () => setOpening(false),
  });

  const planQ = useQuery({
    queryKey: ['my-subscription'],
    queryFn: () => billingApi.mySubscription(),
    refetchInterval: (query) => (
      planEnded(query.state.error) || (purchase.waiting && query.state.data?.planCode === 'FREE') ? RECHECK_MS : false
    ),
  });
  const historyQ = useQuery({ queryKey: ['billing-history'], queryFn: () => billingApi.history() });
  const onFree = planQ.data?.planCode === 'FREE';
  const accountsQ = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(), enabled: onFree });

  const refresh = () => {
    void planQ.refetch();
    void historyQ.refetch();
    if (onFree) void accountsQ.refetch();
  };
  const planChanged = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['my-subscription'] }),
    queryClient.invalidateQueries({ queryKey: ['entitlements'] }),
  ]);

  const page = (children: ReactNode) => (
    <GlassScreen style={styles.fill}>
      <TabScrollView
        contentContainerStyle={padForTabBar(styles.page, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={planQ.isRefetching || historyQ.isRefetching} onRefresh={refresh} tintColor={c.primary} />}
      >
        {children}
      </TabScrollView>
    </GlassScreen>
  );
  const alert = (at: 'band' | 'manage' | 'restore') => (failure?.at === at
    ? <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.dangerInk }]}>{failure.text}</Text> : null);
  const help = () => { trackNavigation('support', 'contextual'); navigation.navigate('SupportTickets'); };

  // The payments only hold the page back the first time. PaymentHistory asks again when it appears after a
  // failure, and going back to loading for that would remove it, and bring it back, for ever.
  if (planQ.isLoading || (historyQ.isLoading && !historyQ.isFetched) || accountsQ.isLoading) {
    return page(
      <View testID="billing-loading" accessible accessibilityLabel="Loading your plan and payments" style={styles.sections}>
        <SkeletonCard lines={3} />
        <SkeletonCard lines={5} />
      </View>
    );
  }
  if (planEnded(planQ.error)) {
    return page(
      <Card style={styles.message}>
        <Text style={[typography.bodyM, { color: c.ink }]}>
          Your paid plan has ended and your account is moving to Free. This page updates by itself when that is done.
        </Text>
        <FootLink label="Get help" onPress={help} />
      </Card>
    );
  }
  const subscription = planQ.data;
  if (!subscription) {
    return page(
      <Card style={styles.message}>
        <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.ink }]}>We couldn’t load your plan. Nothing about it has changed.</Text>
        <Button label="Try again" variant="secondary" loading={planQ.isFetching} onPress={refresh} />
      </Card>
    );
  }

  const { waiting, activatingPlanCode, buying } = purchase;
  const sellsPlus = Platform.OS !== 'ios' || IOS_PURCHASES_ENABLED;
  const status = billingStatus({
    subscription, payments: historyQ.data ?? [], paymentsKnown: !!historyQ.data, sellsPlus, activatingPlanCode,
    slowActivation: waiting?.why === 'slow', waitingForStore: waiting?.why === 'store',
    // Investment holdings do not count towards the Free limit (AccountService.create).
    accountCount: accountsQ.data ? accountsQ.data.filter((a) => a.accountType !== 'INVESTMENT').length : null,
  });
  const { situation } = status;
  // While Premium is hidden, a Premium holder's plan is called Plus (planDisplay.ts).
  const name = visiblePlanName(subscription.planCode, subscription.planName);
  const store = isStore(subscription);
  const website = subscription.hasBillingSubscription && subscription.paymentProvider === 'RAZORPAY';
  // A store plan is managed in the store it came from, which only that store's own phones can open.
  const storeHere = store && (!subscription.storePlatform || subscription.storePlatform === (Platform.OS === 'ios' ? 'IOS' : 'ANDROID'));
  const until = subscription.renewalDate && isAhead(subscription.renewalDate) ? longDay(subscription.renewalDate) : null;
  const offered = sellsPlus && !subscription.hasBillingSubscription && (situation === 'free' || situation === 'unfinished');
  const canRestore = situation !== 'activating' && situation !== 'slow' && (storeHere || offered);

  async function openOutside(url: string, at: 'band' | 'manage', otherwise: string) {
    setFailure(null);
    // Whatever is changed there must show on return, however soon that is: a fetch younger than 30
    // seconds is otherwise not repeated when the app comes back.
    for (const queryKey of [['my-subscription'], ['billing-history'], ['entitlements']]) {
      void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    }
    try {
      await Linking.openURL(url);
    } catch (e) {
      setFailure({ at, text: toUserMessage(e, otherwise) });
    }
  }
  const manageOnWeb = (at: 'band' | 'manage') =>
    void openOutside(webUrl('/app/billing'), at, 'We couldn’t open the Billing page. Please try again.');
  const manageInStore = () => void openOutside(
    Platform.OS === 'ios' ? IOS_MANAGE_SUBSCRIPTIONS_URL : ANDROID_MANAGE_SUBSCRIPTIONS_URL,
    'band', 'We couldn’t open your subscription settings. Please try again.',
  );

  const act = (what: 'pause' | 'resume') => singleFlight(async () => {
    setFailure(null);
    setDoing(what);
    const startedAt = requestStartedAt();
    try {
      await billingApi[what]();
      hapticSuccess();
    } catch (e) {
      hapticError();
      reportTransportFailure(e, `my-subscription:${what}`, startedAt);
      setFailure({ at: what === 'pause' ? 'manage' : 'band', text: toUserMessage(e, `We couldn’t ${what} your subscription. Please try again.`) });
    }
    // Also after a refusal: the plan may have changed elsewhere.
    await planChanged();
    setDoing(null);
  });

  const confirmPause = () => AppAlert.alert(
    `Pause ${name}?`,
    `Payments stop and ${name} features turn off straight away${until ? `, even though you’ve paid until ${until}` : ''}. You won’t need to enter your payment details again to resume.`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Pause', style: 'default', onPress: () => void act('pause') }],
  );

  const restore = () => singleFlight(async () => {
    setFailure(null);
    setRestored(false);
    setDoing('restore');
    try {
      await restorePurchases();
      setRestored(true);
    } catch (e) {
      reportHandledError(e, 'subscription:restore');
      setFailure({ at: 'restore', text: 'We couldn’t check your purchases. Please try again.' });
    }
    await planChanged();
    setDoing(null);
  });

  const ios = Platform.OS === 'ios';
  const webButton = <BandButton key="web" label="Manage on web" quiet={situation === 'paused' && !ios} onPress={() => manageOnWeb('band')} />;
  const resumeButton = <BandButton key="resume" label={`Resume ${name}`} quiet={ios} busy={doing === 'resume'} onPress={() => void act('resume')} />;
  const bandActions = storeHere ? <BandButton label="Manage subscription" onPress={manageInStore} />
    : !website ? null
      : situation === 'paused' ? (ios ? [webButton, resumeButton] : [resumeButton, webButton])
        : situation === 'past-due' || (situation === 'ending' && subscription.autoRenewResumable) ? webButton
          : null;

  const webRow = (
    <ManageRow key="web" title="Change or cancel" desc={`You got ${name} on the Fynora website. Update your card, change your plan or cancel there.`}>
      <Button label="Manage on web" variant={ios ? 'primary' : 'secondary'} onPress={() => manageOnWeb('manage')} />
    </ManageRow>
  );
  const pauseRow = (
    <ManageRow
      key="pause" title={`Pause ${name}`}
      desc={`Payments and ${name} features stop straight away${until ? `, even though you’ve paid until ${until}` : ''}. Resume any time.`}
    >
      <Button label="Pause" variant="secondary" loading={doing === 'pause'} onPress={confirmPause} />
    </ManageRow>
  );
  const rows = !website || situation !== 'active' ? [] : ios ? [webRow, pauseRow] : [pauseRow, webRow];

  return (
    <>
      {page(
        <View style={styles.sections}>
          <View style={styles.block}>
            <StatusBand status={status}>{bandActions}</StatusBand>
            {alert('band')}
          </View>

          {offered ? (
            <View style={styles.block}>
              <PlusOffer buying={buying} disabled={buying !== null || doing !== null} onBuy={(plan) => void purchase.buy(plan)} />
              {purchase.error ? <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.dangerInk }]}>{purchase.error}</Text> : null}
            </View>
          ) : null}

          {rows.length > 0 ? (
            <View style={styles.manage}>
              <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>Manage your plan</Text>
              <Card style={styles.rows}>
                {rows[0]}
                <View style={[styles.divider, { backgroundColor: c.border }]} />
                {rows[1]}
              </Card>
              {alert('manage')}
            </View>
          ) : null}

          {canRestore ? (
            <View style={styles.block}>
              <Button label="Restore purchases" variant="secondary" loading={doing === 'restore'} disabled={buying !== null} onPress={() => void restore()} />
              {restored ? (
                <Text accessibilityLiveRegion="polite" style={[typography.bodyM, { color: c.muted }]}>
                  Done. If your {Platform.OS === 'ios' ? 'App Store' : 'Google Play'} account has a plan, it shows here in a few minutes.
                </Text>
              ) : null}
              {alert('restore')}
            </View>
          ) : null}

          <PaymentHistory subscription={subscription} expected={website} />

          <View style={[styles.foot, { borderTopColor: c.border }]}>
            <FootLink label="Refund policy" role="link" onPress={() => openWebUrl('/refund-policy')} />
            <FootLink label="Get help" onPress={help} />
            <FootLink label="Invite friends" onPress={() => { trackNavigation('referrals', 'contextual'); navigation.navigate('Referrals'); }} />
          </View>
        </View>
      )}
      {opening ? (
        <PlusOpening
          confirmed={subscription.planCode === 'PLUS' && subscription.hasBillingSubscription}
          renewsOn={subscription.autoRenew ? subscription.renewalDate : null}
          onClose={() => setOpening(false)}
        />
      ) : null}
    </>
  );
}

function ManageRow({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  const c = useTheme();
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={[typography.labelM, { color: c.ink }]}>{title}</Text>
        <Text style={[typography.bodyS, { color: c.muted }]}>{desc}</Text>
      </View>
      {children}
    </View>
  );
}

function FootLink({ label, onPress, role = 'button' }: { label: string; onPress: () => void; role?: 'button' | 'link' }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole={role} style={styles.footLink}>
      <Text style={[typography.labelM, styles.underlined, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { padding: spacing.md },
  sections: { gap: spacing.lg },
  block: { gap: spacing.ms },
  message: { gap: spacing.ms, alignItems: 'flex-start' },
  manage: { gap: spacing.sm },
  rows: { padding: 0, paddingHorizontal: spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.ms, paddingVertical: spacing.md },
  divider: { height: StyleSheet.hairlineWidth },
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: 180, gap: 2 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs },
  footLink: { minHeight: 44, justifyContent: 'center' },
  underlined: { textDecorationLine: 'underline' },
});
