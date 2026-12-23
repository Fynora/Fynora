import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, StyleSheet, Pressable, ActivityIndicator, Platform } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fmtDate } from '../lib/format';
import { billingApi, type MySubscription } from '../api/endpoints';
import { BillingHistorySection } from '../components/BillingHistorySection';
import { purchasePlan } from '../lib/revenueCat';
import { isPlanVisible } from '../lib/planDisplay';
import { IOS_PURCHASES_ENABLED } from '../lib/iosPurchases';
import { usePlusOffer } from '../lib/planOffer';
import { useTheme } from '../theme';
import { GlassScreen } from '../components/GlassScreen';
import { GlassSurface } from '../components/GlassSurface';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';

const PLANS = [
  { code: 'PLUS' as const, name: 'Plus', price: '₹249/mo' },
  { code: 'PREMIUM' as const, name: 'Premium', price: '₹799/mo' },
];

const CHECK_LIMIT_MS = 8000;

// Design spec §6.1 step 5: activation is only ever trusted from the backend's verified RevenueCat
// webhook, never purchasePlan()'s own promise resolving -- there is a real race between the
// store's purchase sheet closing and the webhook actually landing. Mirrors web's own
// useActivationPoll (Billing.tsx): same 2s/30s cadence, same "check until the plan matches"
// criterion. `isCancelled` lets the caller stop early if the screen unmounts mid-poll --
// otherwise a user who navigates away right after tapping Subscribe would leave this looping
// in the background for up to 30s, still hitting the network and (without a guard at the call
// site too) trying to setState on an unmounted component. intervalMs/timeoutMs are parameters
// only so tests can override them; production always calls this with the defaults.
// Returns the active subscription, or null when time ran out. A check that fails (a dropped
// connection) saw nothing and is tried again: the customer has paid, so it is not a failed purchase.
async function pollForActivation(
  expectedPlanCode: string,
  isCancelled: () => boolean,
  intervalMs = 2000,
  timeoutMs = 30000
): Promise<MySubscription | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !isCancelled()) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    if (isCancelled()) return null;
    // Not left to the request's own 30-second limit: one that hangs must neither use up the whole wait
    // nor hold the screen past the deadline. An app that comes back after the deadline still gets one.
    const limit = Math.max(Math.min(CHECK_LIMIT_MS, deadline - Date.now()), intervalMs);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = await Promise.race([
      billingApi.mySubscription().catch(() => null),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), limit); }),
    ]);
    clearTimeout(timer);
    if (current?.planCode === expectedPlanCode && current.hasBillingSubscription) return current;
  }
  return null;
}

/** Mobile equivalent of frontend/src/pages/landing/Pricing.tsx, but purchase happens right here
 *  (design spec §8) -- unlike web, there's no separate marketing-site/app split on mobile. Only
 *  reachable post-auth (design spec §2's "purchase requires authentication" decision) and only
 *  shown when mySubscription() has no active paid payment_provider (design spec §6.3). */
export function PaywallScreen({ onPlusPaid, onPlusNotConfirmed }: {
  /** The store took the payment for Plus. Nothing is on yet. */
  onPlusPaid?: () => void;
  /** Time ran out before the server said Plus is on. */
  onPlusNotConfirmed?: () => void;
} = {}) {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const queryClient = useQueryClient();
  const [purchasing, setPurchasing] = useState<string | null>(null);
  const [activatingPlanCode, setActivatingPlanCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slowActivation, setSlowActivation] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const { data: subscription } = useQuery({
    queryKey: ['my-subscription'],
    queryFn: () => billingApi.mySubscription(),
  });
  // Play's own first-month price (e.g. the Diwali offer), only when Play would charge it to this
  // customer -- see usePlusOffer. Subscribe buys the same option, so the price shown is the one paid.
  const plusOffer = usePlusOffer();

  if (subscription?.hasBillingSubscription) {
    return null; // design spec §6.3/§6.4 -- caller (SubscriptionScreen) routes to MySubscriptionScreen instead
  }

  // A running free Plus (Fynora's gift, or a referral reward): say so above the plans, so this
  // screen does not read as if the customer were on Free.
  const freeGrant = subscription?.freeGrant ?? null;
  const freeGrantNotice = freeGrant ? (
    <GlassSurface style={styles.card} testID="free-grant-notice">
      <Text style={[styles.planName, { color: c.ink }]}>You have {freeGrant.planName}</Text>
      <Text style={[styles.planPrice, { color: c.muted }]}>
        Free access until {fmtDate(freeGrant.endsAt)}. Nothing to pay and nothing to cancel.
      </Text>
    </GlassSurface>
  ) : null;

  // iPhone: no Subscribe until App Store purchases are ready (lib/iosPurchases.ts). Past payments
  // stay visible; the notice has no link to buy elsewhere (App Review, see that file).
  if (Platform.OS === 'ios' && !IOS_PURCHASES_ENABLED) {
    return (
      <GlassScreen style={styles.glassRoot}>
        <ScrollView contentContainerStyle={padForTabBar(styles.container, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
          {freeGrantNotice}
          <GlassSurface style={styles.card}>
            <Text style={[styles.planName, { color: c.ink }]}>You can&apos;t buy Plus in this app right now</Text>
            <Text style={[styles.planPrice, { color: c.muted }]}>
              Your current plan&apos;s features keep working.
            </Text>
          </GlassSurface>
          <BillingHistorySection paymentProvider={null} hideWhenEmpty />
        </ScrollView>
      </GlassScreen>
    );
  }

  async function handlePurchase(planCode: 'PLUS' | 'PREMIUM') {
    setError(null);
    setSlowActivation(false);
    setPurchasing(planCode);
    try {
      await purchasePlan(planCode, 'MONTHLY');
      if (!mountedRef.current) return;
      setActivatingPlanCode(planCode);
      if (planCode === 'PLUS') onPlusPaid?.();
      const active = await pollForActivation(planCode, () => !mountedRef.current);
      if (!mountedRef.current) return;
      if (active) {
        queryClient.setQueryData(['my-subscription'], active);
      } else {
        setSlowActivation(true);
        if (planCode === 'PLUS') onPlusNotConfirmed?.();
      }
      await queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
      await queryClient.invalidateQueries({ queryKey: ['entitlements'] });
    } catch (e: any) {
      if (mountedRef.current) setError(e.message ?? "We couldn't complete your purchase. Please try again.");
    } finally {
      if (mountedRef.current) {
        setPurchasing(null);
        setActivatingPlanCode(null);
      }
    }
  }

  const activatingPlanName = PLANS.find((p) => p.code === activatingPlanCode)?.name;

  return (
    <GlassScreen style={styles.glassRoot}>
    <ScrollView contentContainerStyle={padForTabBar(styles.container, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
      {freeGrantNotice}
      {error && <Text style={[styles.error, { color: c.dangerInk }]}>{error}</Text>}
      {slowActivation && (
        <Text style={[styles.note, { color: c.ink }]}>
          We’re still turning on your plan. You don’t need to pay again. Check back here in a few minutes.
        </Text>
      )}
      {activatingPlanName && (
        <Text style={[styles.note, { color: c.muted }]}>
          Activating your {activatingPlanName} plan…
        </Text>
      )}
      {PLANS.filter((plan) => isPlanVisible(plan.code)).map((plan) => (
        <GlassSurface key={plan.code} style={styles.card}>
          <Text style={[styles.planName, { color: c.ink }]}>{plan.name}</Text>
          {plan.code === 'PLUS' && plusOffer ? (
            <>
              {plusOffer.label && (
                <Text testID="plan-offer-plus" style={[styles.offerBadge, { color: c.warningInk }]}>
                  {plusOffer.lastDay ? `${plusOffer.label} · ends ${plusOffer.lastDay}` : plusOffer.label}
                </Text>
              )}
              <Text testID="plan-price-plus" style={[styles.offerPrice, { color: c.ink }]}>
                {plusOffer.offerPrice} for your first month
              </Text>
              <Text style={[styles.planPrice, { color: c.muted }]}>then {plusOffer.regularPrice}/mo</Text>
            </>
          ) : (
            <Text style={[styles.planPrice, { color: c.muted }]}>{plan.price}</Text>
          )}
          <Pressable accessibilityRole="button"
            disabled={purchasing !== null || activatingPlanCode !== null || slowActivation}
            onPress={() => handlePurchase(plan.code)}
            style={[styles.button, { backgroundColor: c.primary, opacity: purchasing || activatingPlanCode || slowActivation ? 0.6 : 1 }]}
          >
            {purchasing === plan.code ? (
              <ActivityIndicator color={c.onPrimary} />
            ) : (
              <Text style={[styles.buttonText, { color: c.onPrimary }]}>Subscribe</Text>
            )}
          </Pressable>
        </GlassSurface>
      ))}

      {/* A lapsed payer lands here (no live billing subscription) but their past payments, and so
          their invoices, are still theirs to fetch. Nothing renders for someone who never paid. */}
      <BillingHistorySection paymentProvider={null} hideWhenEmpty />
    </ScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  container: { padding: 16, gap: 16 },
  error: { fontSize: 13, marginBottom: 8 },
  note: { fontSize: 13, marginBottom: 8 },
  card: { borderWidth: 1, borderRadius: 16, padding: 20, gap: 8 },
  planName: { fontSize: 18, fontWeight: '700' },
  planPrice: { fontSize: 14 },
  offerBadge: { fontSize: 12, fontWeight: '700' },
  offerPrice: { fontSize: 16, fontWeight: '700' },
  button: { marginTop: 12, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  buttonText: { fontWeight: '600' },
});
