import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { billingApi, accountsApi, userApi } from '../api/endpoints';
import type { BillingHistoryEntry, MySubscription } from '../api/endpoints';
import { CheckoutLoadError, openRazorpayCheckout } from '../lib/razorpayCheckout';
import { downloadBlob } from '../lib/download';
import { FinoraCard, Button, ConfirmDialog, Skeleton } from '../design-system';
import { INTENDED_BILLING_CYCLE_KEY, PLANS, yearlySavingsPct, type BillingCycle } from './landing/plans';
import { offerFor, useBillingOffers } from './landing/offers';
import { isPlanVisible, visiblePlanName } from '../lib/planDisplay';
import { trackNavigation } from '../lib/trackNavigation';
import { PlusOpening } from '../components/PlusOpening';
import {
  billingStatus, cardName, cycleWord, isAhead, isStore, listPrice, longDay, planByCode, planNameOf,
} from './billing/billingStatus';
import { BandButton, StatusBand } from './billing/StatusBand';
import { PlusOffer } from './billing/PlusOffer';
import { PaymentHistory } from './billing/PaymentHistory';

/** The server has no current plan to show: a cancelled plan has reached its end and the hourly job has
 *  not yet moved the account to Free. */
const planEnded = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 404;

/** Why something failed, in the server's own words when it has any. A crash there says only
 *  "Unexpected error", which tells a customer nothing. */
function reasonFor(e: unknown, otherwise: string): string {
  if (e instanceof CheckoutLoadError) return `${e.message} If you use an ad blocker, turn it off for this page.`;
  const answer = (e as { response?: { data?: { message?: string; errorCode?: string } } } | null)?.response?.data;
  return answer?.message && answer.errorCode !== 'INTERNAL_ERROR' ? answer.message : otherwise;
}

const TIER_RANK: Record<string, number> = { FREE: 0, PLUS: 1, PREMIUM: 2 };

/** Polls `mySubscription` after a successful checkout until the plan actually flips, or 30
 *  seconds pass -- activation only ever comes from the backend's verified webhook, never from
 *  Checkout's own success callback. Settles once, with the active subscription or, when time ran
 *  out, null. A check that fails (a dropped connection) is a check that saw nothing: the next one
 *  tries again, and the deadline still ends it. */
function useActivationPoll(expectedPlanCode: string | null, onSettled: (active: MySubscription | null) => void) {
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    if (!expectedPlanCode) return;
    const deadline = Date.now() + 30_000;
    let settled = false;
    function settle(active: MySubscription | null) {
      if (settled) return;
      settled = true;
      clearInterval(interval);
      onSettledRef.current(active);
    }
    const interval = setInterval(() => {
      // Not left to the answer below: a request that hangs must not hold the page past the deadline.
      if (Date.now() > deadline) { settle(null); return; }
      billingApi.mySubscription().then(
        (current) => { if (current.planCode === expectedPlanCode && current.hasBillingSubscription) settle(current); },
        () => undefined,
      );
    }, 2000);
    return () => { settled = true; clearInterval(interval); };
  }, [expectedPlanCode]);
}

/** One line of "Manage your plan": what it is, what happens, and the button that does it. */
function ManageRow({ title, desc, children }: { title: string; desc: string; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-4 md:px-5 py-4">
      <div className="flex-1 basis-64 min-w-0">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="text-sm text-muted mt-0.5 max-w-[70ch] text-pretty">{desc}</p>
      </div>
      {children}
    </li>
  );
}

const ROW_BUTTON = 'min-h-[44px] !text-sm';
const FOOT_LINK = 'inline-flex items-center min-h-[44px] text-sm font-medium text-ink underline underline-offset-[3px]';

export default function Billing() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // The message sits at the top and the button that caused it may be far below.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'center' });
  }, [error]);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [confirmingPause, setConfirmingPause] = useState(false);
  const [confirmingCancelPendingOrder, setConfirmingCancelPendingOrder] = useState(false);
  // Yearly first, unless the visitor chose monthly on the public pricing page before signing up -- see
  // INTENDED_BILLING_CYCLE_KEY's own doc comment (plans.ts) for why that is a one-time,
  // immediately-cleared carry-through rather than a durable preference. Only the offer to someone on
  // Free reads this; a subscriber's own cycle is always subscription.billingCycle.
  const [cycle, setCycle] = useState<BillingCycle>(() => {
    try {
      return localStorage.getItem(INTENDED_BILLING_CYCLE_KEY) === 'monthly' ? 'monthly' : 'yearly';
    } catch {
      return 'yearly';
    }
  });

  // One-time consumption: read into initial state above, then cleared immediately so a much
  // later, unrelated Billing visit never re-applies a stale landing-page toggle from this browser.
  useEffect(() => {
    try {
      localStorage.removeItem(INTENDED_BILLING_CYCLE_KEY);
    } catch {
      // Nothing to clean up if storage was blocked in the first place.
    }
  }, []);

  const [activatingPlanCode, setActivatingPlanCode] = useState<string | null>(null);
  // The full-screen moment after paying for Plus: 'waiting' until the server says Plus is on. Closed
  // while waiting, it stays closed.
  const [opening, setOpening] = useState<'waiting' | MySubscription | null>(null);
  // The plan that was paid for but not confirmed in time.
  const [slowPlanCode, setSlowPlanCode] = useState<string | null>(null);
  // Which payment rows' View/Download are in flight -- a Set, not a single id, so fetching one
  // row's invoice doesn't block a click on a different row (bug found on review: an earlier
  // single-id version disabled only the busy row's own buttons but still no-op'd a click on any
  // OTHER row via the same "one thing at a time" guard, silently swallowing the click).
  const [invoiceBusyIds, setInvoiceBusyIds] = useState<Set<string>>(new Set());
  // One guard for every flow that opens the Razorpay window, so two can never be open at once.
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Razorpay took a new card for this subscription: when it did, the subscription was in this status.
  const [cardSentWhile, setCardSentWhile] = useState<string | null>(null);
  // A payment was just made: how many rows the history had, and when to stop looking for the new one.
  const [awaitedPayment, setAwaitedPayment] = useState<{ after: number; until: number } | null>(null);

  const offers = useBillingOffers();
  const {
    data: subscription, error: subError, isLoading: subLoading, isFetching: subFetching, refetch: refetchSubscription,
  } = useQuery({
    queryKey: ['my-subscription'],
    queryFn: () => billingApi.mySubscription(),
    // Whatever only the server will learn next, the page keeps looking for, so it catches up by itself.
    refetchInterval: (query) => {
      const s = query.state.data;
      if (planEnded(query.state.error)) return 60_000;
      if (!s) return false;
      if (slowPlanCode && s.planCode !== slowPlanCode) return 15_000;
      if (s.pendingOrder || (cardSentWhile === 'PAST_DUE' && s.status === 'PAST_DUE')) return 15_000;
      const renewalDue = s.hasBillingSubscription && s.status === 'ACTIVE' && !!s.renewalDate && !isAhead(s.renewalDate);
      return renewalDue ? 60_000 : false;
    },
  });
  const planCode = subscription?.planCode;
  // The subscription changed while the page was open, however that was found out.
  const { status: subStatus, renewalDate } = subscription ?? {};
  const seen = useRef<{ planCode: string; subStatus?: string; renewalDate?: string | null } | null>(null);
  useEffect(() => {
    if (!planCode) return;
    const before = seen.current;
    seen.current = { planCode, subStatus, renewalDate };
    if (!before) return;
    const periodChanged = before.planCode !== planCode || before.renewalDate !== renewalDate;
    if (!periodChanged && before.subStatus === subStatus) return;
    setSlowPlanCode((slow) => (slow === planCode ? null : slow));
    // Razorpay reports a plan and its payment separately, and the payment can arrive later.
    if (periodChanged && planCode !== 'FREE') {
      const after = queryClient.getQueryData<BillingHistoryEntry[]>(['billing-history'])?.length ?? 0;
      setAwaitedPayment({ after, until: Date.now() + 90_000 });
    }
    void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-history'] });
  }, [planCode, subStatus, renewalDate, queryClient]);

  const { data: entries, isLoading: historyLoading, isError: historyFailed, refetch: refetchHistory } = useQuery({
    queryKey: ['billing-history'],
    queryFn: () => billingApi.history(),
    refetchInterval: (query) => (awaitedPayment && Date.now() < awaitedPayment.until
      && (query.state.data?.length ?? 0) <= awaitedPayment.after ? 5_000 : false),
  });
  const { data: accounts, isLoading: accountsLoading } = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  // Bug found in review (pre-redesign): openRazorpayCheckout was never given a `prefill`, so
  // Razorpay's widget always asked for contact details fresh even though Fynora already has the
  // user's verified email and phone. 'user-settings' matches the queryKey Dashboard.tsx already
  // uses for the same GET /users/me call.
  const { data: userSettings } = useQuery({
    queryKey: ['user-settings'],
    queryFn: () => userApi.get(),
  });
  const checkoutPrefill = userSettings
    ? {
        email: userSettings.email,
        name: userSettings.fullName,
        // Google sign-in accounts can have no phone number at all -- omit rather than send "null".
        ...(userSettings.phoneNumber ? { contact: userSettings.phoneNumber } : {}),
      }
    : undefined;

  /** The payment window reported success. Nothing is on yet: that is the poll's to find out. */
  function paid(planCode: string) {
    setSlowPlanCode(null);
    setActivatingPlanCode(planCode);
    if (planCode === 'PLUS') setOpening('waiting');
  }

  useActivationPoll(activatingPlanCode, (active) => {
    setActivatingPlanCode(null);
    setOpening((now) => (now === 'waiting' ? active : now));
    setSlowPlanCode(active ? null : activatingPlanCode);
    // The plan is known to be on, so the page says so even if the next request fails.
    if (active) queryClient.setQueryData(['my-subscription'], active);
    void queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
  });

  // Returned from each mutation below, so its button stays busy until the page shows the new state.
  // After a refusal too: the server then knows something this page does not.
  const refreshPlan = () => queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
  const refreshPlanAndFeatures = () => {
    void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
    return refreshPlan();
  };

  const cancelMutation = useMutation({
    onMutate: () => setError(null),
    mutationFn: () => billingApi.cancel(),
    onSuccess: () => refreshPlan().then(() => setConfirmingCancel(false)),
    onError: (e: unknown) => {
      setConfirmingCancel(false);
      setError(reasonFor(e, "We couldn't cancel your subscription. Please try again."));
      return refreshPlan();
    },
  });

  const pauseMutation = useMutation({
    onMutate: () => setError(null),
    mutationFn: () => billingApi.pause(),
    onSuccess: () => refreshPlanAndFeatures().then(() => setConfirmingPause(false)),
    onError: (e: unknown) => {
      setConfirmingPause(false);
      setError(reasonFor(e, "We couldn't pause your subscription. Please try again."));
      return refreshPlan();
    },
  });

  const resumeMutation = useMutation({
    onMutate: () => setError(null),
    mutationFn: () => billingApi.resume(),
    onSuccess: refreshPlanAndFeatures,
    onError: (e: unknown) => {
      setError(reasonFor(e, "We couldn't resume your subscription. Please try again."));
      return refreshPlan();
    },
  });

  // design spec at docs/superpowers/specs/2026-09-08-billing-auto-renew-resume-design.md.
  // Deliberately a separate mutation/name from resumeMutation above -- that one un-pauses a
  // PAUSED subscription (a real, separate Razorpay feature); this one undoes a pending,
  // not-yet-dispatched cancellation. Never touches entitlements: access is untouched either way
  // until the subscription actually reaches its period end.
  const undoCancellationMutation = useMutation({
    onMutate: () => setError(null),
    mutationFn: () => billingApi.undoCancellation(),
    onSuccess: refreshPlan,
    onError: (e: unknown) => {
      setError(reasonFor(e, "We couldn't undo the cancellation. Please try again."));
      return refreshPlan();
    },
  });

  const cancelPendingOrderMutation = useMutation({
    onMutate: () => setError(null),
    mutationFn: () => billingApi.cancelPendingOrder(),
    onSuccess: () => refreshPlan().then(() => setConfirmingCancelPendingOrder(false)),
    onError: (e: unknown) => {
      setConfirmingCancelPendingOrder(false);
      setError(reasonFor(e, 'We couldn\'t cancel this payment. Please try again.'));
      return refreshPlan();
    },
  });

  async function resumePendingOrder() {
    if (!subscription?.pendingOrder || isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const result = await openRazorpayCheckout({
        key: subscription.pendingOrder.keyId,
        subscription_id: subscription.pendingOrder.razorpaySubscriptionId,
        name: 'Fynora',
        description: `${subscription.pendingOrder.planCode} — ${subscription.pendingOrder.billingCycle}`,
        prefill: checkoutPrefill,
      });
      if (result) paid(subscription.pendingOrder.planCode);
    } catch (e: unknown) {
      setError(reasonFor(e, 'We couldn\'t continue this payment. Please try again.'));
      void refreshPlan();
    } finally {
      setIsSubmitting(false);
    }
  }

  // Razorpay's documented way to update the card on an already-active subscription: reopen
  // Standard Checkout with the SAME subscription_id (identical mechanism to resumePendingOrder
  // above) rather than any separate "save card" API. The resulting webhook (subscription.activated
  // or subscription.charged, whichever fires next) is what actually persists the new card --
  // invalidating my-subscription just gives that a chance to show up once it lands.
  //
  // Shares isSubmitting with subscribeToPlan/resumePendingOrder rather than its own flag --
  // that state's own comment says it guards those two against opening two Razorpay widgets at
  // once, and this is a third flow that opens the same widget, so it joins the same guard rather
  // than racing it with an independent one.
  async function updatePaymentMethod() {
    if (!subscription?.paymentMethod || isSubmitting) return;
    setError(null);
    setCardSentWhile(null);
    setIsSubmitting(true);
    try {
      const result = await openRazorpayCheckout({
        key: subscription.paymentMethod.keyId,
        subscription_id: subscription.paymentMethod.razorpaySubscriptionId,
        name: 'Fynora',
        description: 'Update payment method',
        subscription_card_change: true,
        prefill: checkoutPrefill,
      });
      // The server stores the new card with the next successful charge, so until then the page can
      // only say that Razorpay has it. A dismissed window changed nothing.
      if (result) {
        setCardSentWhile(subscription.status);
        void refreshPlan();
      }
    } catch (e: unknown) {
      setError(reasonFor(e, "We couldn't update your payment method. Please try again."));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function subscribeToPlan(planCode: string, cycle: string) {
    if (isSubmitting || planCode === subscription?.planCode) return;
    setError(null);
    setIsSubmitting(true);
    try {
      if (!subscription?.hasBillingSubscription) {
        const checkout = await billingApi.checkout(planCode, cycle);
        const result = await openRazorpayCheckout({
          key: checkout.keyId,
          subscription_id: checkout.razorpaySubscriptionId,
          name: 'Fynora',
          description: `${planCode} — ${cycle}`,
          prefill: checkoutPrefill,
        });
        if (result) paid(planCode);
        return;
      }
      const isUpgrade = TIER_RANK[planCode] > TIER_RANK[subscription.planCode];
      const checkout = await billingApi.changePlan(planCode, cycle);
      if (isUpgrade && checkout) {
        const result = await openRazorpayCheckout({
          key: checkout.keyId,
          subscription_id: checkout.razorpaySubscriptionId,
          name: 'Fynora',
          description: `${planCode} — ${cycle}`,
          prefill: checkoutPrefill,
        });
        if (result) paid(planCode);
      }
    } catch (e: unknown) {
      setError(reasonFor(e, subscription?.hasBillingSubscription
        ? "We couldn't change your plan. Please try again."
        : 'We couldn’t start the payment. Please try again in a few minutes.'));
    } finally {
      // Closed without paying, refused or changed: the server may now hold an unfinished payment.
      void refreshPlan();
      setIsSubmitting(false);
    }
  }

  // View opens the PDF in a new tab (a blob: URL, so the browser's own viewer renders it inline
  // regardless of the response's Content-Disposition: attachment header -- that header only
  // governs a direct HTTP navigation, not a client-fetched blob). Download saves it via the same
  // shared helper every other file download in this app uses.
  async function viewInvoice(paymentId: string) {
    if (invoiceBusyIds.has(paymentId)) return;
    setError(null);
    setInvoiceBusyIds((prev) => new Set(prev).add(paymentId));
    // Opened during the click itself: Safari and strict pop-up settings block a tab that is opened
    // only after the PDF has arrived.
    const tab = window.open('', '_blank');
    try {
      const blob = await billingApi.invoicePdf(paymentId);
      if (tab) {
        const url = URL.createObjectURL(blob);
        tab.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        // No tab allowed at all: the invoice still has to reach them.
        downloadBlob(blob, `fynora-invoice-${paymentId.slice(0, 8)}.pdf`);
      }
    } catch (e: unknown) {
      tab?.close();
      setError(reasonFor(e, "We couldn't open this invoice. Please try again."));
    } finally {
      setInvoiceBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(paymentId);
        return next;
      });
    }
  }

  async function downloadInvoice(paymentId: string) {
    if (invoiceBusyIds.has(paymentId)) return;
    setError(null);
    setInvoiceBusyIds((prev) => new Set(prev).add(paymentId));
    try {
      const blob = await billingApi.invoicePdf(paymentId);
      downloadBlob(blob, `fynora-invoice-${paymentId.slice(0, 8)}.pdf`);
    } catch (e: unknown) {
      setError(reasonFor(e, "We couldn't download this invoice. Please try again."));
    } finally {
      setInvoiceBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(paymentId);
        return next;
      });
    }
  }

  if (subLoading || historyLoading || (planCode === 'FREE' && accountsLoading)) {
    return (
      <div className="max-w-[57.5rem]">
        <Skeleton.Region label="Loading your plan and payments" className="space-y-6">
          <Skeleton.Block className="h-9 w-32" />
          <Skeleton.Block className="h-56 w-full" />
          <Skeleton.Block className="h-64 w-full" />
        </Skeleton.Region>
      </div>
    );
  }

  const heading = <h1 className="text-2xl md:text-3xl font-bold text-ink font-display">Billing</h1>;
  if (planEnded(subError)) {
    return (
      <div className="space-y-5 max-w-[57.5rem]">
        {heading}
        <FinoraCard padding="lg">
          <p role="status" className="text-sm text-ink">
            Your paid plan has ended and your account is moving to Free. This page updates by itself when that is done.
            {' '}<Link to="/help" className="underline underline-offset-[3px]">Billing help</Link>
          </p>
        </FinoraCard>
      </div>
    );
  }
  if (!subscription) {
    return (
      <div className="space-y-5 max-w-[57.5rem]">
        {heading}
        <FinoraCard padding="lg" className="flex flex-wrap items-center justify-between gap-4">
          <p role="alert" className="text-sm text-ink">We couldn’t load your plan. Nothing about it has changed.</p>
          <Button variant="secondary" className={ROW_BUTTON} loading={subFetching} onClick={() => void refetchSubscription()}>Try again</Button>
        </FinoraCard>
      </div>
    );
  }

  const payments = entries ?? [];
  const stillTurningOn = !!slowPlanCode && planCode !== slowPlanCode;
  // While a payment window is open or a payment is being confirmed, nothing else may start one.
  const paying = isSubmitting || !!activatingPlanCode || stillTurningOn;
  const order = subscription.pendingOrder;
  const status = billingStatus({
    subscription, payments, paymentsKnown: !!entries, activatingPlanCode, slowActivation: stillTurningOn,
    // Investment holdings do not count towards the Free limit (AccountService.create).
    accountCount: accounts ? accounts.filter((a) => a.accountType !== 'INVESTMENT').length : null,
    pendingPrice: order && !offerFor(offers, order.planCode, order.billingCycle === 'YEARLY' ? 'yearly' : 'monthly')
      ? listPrice(order.planCode, order.billingCycle) : null,
  });
  const { situation } = status;
  const cardNote = !cardSentWhile ? null
    // A plan that is ending or paused has no next payment for it to show after.
    : cardSentWhile !== 'PAST_DUE' ? (situation === 'active' ? 'Razorpay has your new card. It shows here after your next payment.' : null)
      : situation === 'past-due' ? 'Razorpay has your new card. This page updates by itself once the payment is confirmed.'
        : situation === 'active' ? 'Your payment went through.' : null;

  // While Premium is hidden, a Premium holder's plan NAME reads as Plus (planDisplay.ts). Every price
  // and billing decision reads subscription.planCode itself: swapping those once showed Plus's price
  // for a subscription billed at Premium's, and left its holder no way to move to Plus.
  const name = visiblePlanName(subscription.planCode, subscription.planName);
  // Neither store lets an app cancel or change a subscription bought there, so all of it is read-only.
  const manageable = !isStore(subscription) && (situation === 'active' || situation === 'ending');
  const until = subscription.renewalDate && isAhead(subscription.renewalDate) ? longDay(subscription.renewalDate) : null;
  // A cancellation this close goes to Razorpay at once (BillingCheckoutService.cancel), which has no way back.
  const daysAhead = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
  const renewsToday = !!until && !isAhead(subscription.renewalDate, daysAhead(1));
  const cancelIsFinal = !!until && !isAhead(subscription.renewalDate, daysAhead(2));
  const card = cardName(subscription);
  // Razorpay only lets a card be replaced, and only while the subscription is active or being retried.
  const cardButton = (render: (onClick: () => void) => ReactNode) => (card ? render(() => void updatePaymentMethod()) : null);
  const every = cycleWord(subscription.billingCycle);
  const yearly = subscription.billingCycle === 'MONTHLY' ? listPrice(subscription.planCode, 'YEARLY') : null;
  const saving = yearlySavingsPct(planByCode(subscription.planCode) ?? PLANS[0]);
  const higherPlans = PLANS.filter((p) => isPlanVisible(p.id) && TIER_RANK[p.id.toUpperCase()] > TIER_RANK[subscription.planCode]);
  const lowerPlans = PLANS.filter((p) => p.id !== 'free' && isPlanVisible(p.id) && TIER_RANK[p.id.toUpperCase()] < TIER_RANK[subscription.planCode]);
  const changePlanTo = (id: string) => void subscribeToPlan(id.toUpperCase(), subscription.billingCycle ?? 'MONTHLY');

  const orderActions = (
    <>
      <BandButton onClick={() => void resumePendingOrder()} disabled={paying}>Continue payment</BandButton>
      <BandButton quiet onClick={() => setConfirmingCancelPendingOrder(true)} disabled={paying}>Cancel this payment</BandButton>
    </>
  );
  const bandActions = situation === 'unfinished' ? orderActions
    : isStore(subscription) ? null
      : situation === 'paused' ? (
        <BandButton onClick={() => resumeMutation.mutate()} busy={resumeMutation.isPending}>Resume {name}</BandButton>
      ) : situation === 'ending' && subscription.autoRenewResumable ? (
        <BandButton onClick={() => undoCancellationMutation.mutate()} busy={undoCancellationMutation.isPending}>Keep {name}</BandButton>
      ) : situation === 'past-due' ? (
        <>
          {cardButton((onClick) => <BandButton onClick={onClick} disabled={paying}>Update card</BandButton>)}
          <BandButton quiet onClick={() => setConfirmingCancel(true)} disabled={paying}>Cancel {name}</BandButton>
        </>
      )
        : null;

  return (
    <div className="space-y-5 max-w-[57.5rem]">
      {heading}

      {error && (
        <div ref={errorRef} role="alert" className="text-sm text-danger bg-danger-bg rounded-lg px-4 py-2.5">{error}</div>
      )}
      {opening && (
        <PlusOpening
          confirmed={opening !== 'waiting'}
          fullName={userSettings?.fullName ?? null}
          renewsOn={opening !== 'waiting' && opening.autoRenew ? opening.renewalDate : null}
          onClose={() => setOpening(null)}
        />
      )}
      {/* An upgrade from one paid plan to another: the band still states the plan they have. */}
      {subscription.planCode !== 'FREE' && (activatingPlanCode || stillTurningOn) && (
        <div role="status" className="text-sm text-ink bg-card border border-border rounded-lg px-4 py-2.5">
          {activatingPlanCode
            ? `Activating your ${planNameOf(activatingPlanCode)} plan…`
            : 'We’re still turning on your plan. You don’t need to pay again. Check back here in a few minutes.'}
        </div>
      )}

      {cardNote && <div role="status" className="text-sm text-ink bg-card border border-border rounded-lg px-4 py-2.5">{cardNote}</div>}

      <div className="space-y-9">
        <StatusBand status={status}>{bandActions}</StatusBand>

        {/* Not after this page saw the payment go through: "isn’t finished" would be wrong. */}
        {order && situation !== 'unfinished' && !activatingPlanCode && !stillTurningOn && (
          <FinoraCard padding="none">
            <ul>
              <ManageRow
                title={`Your ${visiblePlanName(order.planCode, order.planName)} payment isn’t finished`}
                desc="Already paid? This goes away once your payment is confirmed."
              >
                <div className="flex flex-wrap gap-2.5">
                  <Button className={ROW_BUTTON} disabled={paying} onClick={() => void resumePendingOrder()}>Continue payment</Button>
                  <Button variant="secondary" className={ROW_BUTTON} disabled={paying} onClick={() => setConfirmingCancelPendingOrder(true)}>
                    Cancel this payment
                  </Button>
                </div>
              </ManageRow>
            </ul>
          </FinoraCard>
        )}

        {situation === 'free' && (
          <PlusOffer
            cycle={cycle} onCycle={setCycle} offers={offers} disabled={paying}
            onBuy={(code) => void subscribeToPlan(code, cycle === 'yearly' ? 'YEARLY' : 'MONTHLY')}
          />
        )}

        {manageable && (
          <section aria-labelledby="manage-plan">
            <h2 id="manage-plan" className="text-lg font-bold font-display text-ink mb-3">Manage your plan</h2>
            <FinoraCard padding="none">
              <ul className="divide-y divide-border">
                <ManageRow
                  title="Payment method"
                  desc={card
                    // The small payment was seen in Razorpay's test mode on 24 December 2026: ₹5, refunded
                    // within seconds. The amount is Razorpay's to change, so it is not named here.
                    ? `${card}, through Razorpay. Fynora doesn’t store your full card number.${situation === 'active' ? ' To check a new card, Razorpay takes a small payment and refunds it.' : ''}`
                    : 'Paid through Razorpay without a card. It can’t be changed here.'}
                >
                  {/* A plan that is ending takes no more payments, so a new card would have nothing to pay for. */}
                  {situation === 'active' && cardButton((onClick) => <Button variant="secondary" className={ROW_BUTTON} disabled={paying} onClick={onClick}>Update card</Button>)}
                </ManageRow>
                {higherPlans.map((p) => (
                  <ManageRow
                    key={p.id} title={`Move to ${p.name}`}
                    desc={`${listPrice(p.id.toUpperCase(), subscription.billingCycle) ?? p.price}${every ? ` a ${every}` : ''}, GST included. It starts as soon as you pay.`}
                  >
                    <Button variant="secondary" className={ROW_BUTTON} disabled={paying} onClick={() => changePlanTo(p.id)}>Choose {p.name}</Button>
                  </ManageRow>
                ))}
                {situation === 'active' && (
                  <>
                    {!subscription.pendingChange && lowerPlans.map((p) => {
                      const price = listPrice(p.id.toUpperCase(), subscription.billingCycle) ?? p.price;
                      return (
                        <ManageRow
                          key={p.id} title={`Pay ${price} instead`}
                          desc={`${p.name} is ${price}${every ? ` a ${every}` : ''}, GST included, and has every feature you have now. The new price starts ${until ? `on ${until}` : 'with your next payment'}.`}
                        >
                          <Button variant="secondary" className={ROW_BUTTON} disabled={paying} onClick={() => changePlanTo(p.id)}>Switch to {p.name}</Button>
                        </ManageRow>
                      );
                    })}
                    <ManageRow
                      title={`Pause ${name}`}
                      desc={`Payments and ${name} features stop straight away${until ? `, even though you’ve paid until ${until}` : ''}. Resume any time.`}
                    >
                      <Button variant="secondary" className={ROW_BUTTON} disabled={paying} onClick={() => setConfirmingPause(true)}>Pause</Button>
                    </ManageRow>
                    <ManageRow
                      title={`Cancel ${name}`}
                      desc={`You keep ${name} until ${until ?? 'the end of the period you’ve paid for'} and aren’t charged again. Everything you’ve added stays.`}
                    >
                      <Button variant="danger" className={ROW_BUTTON} disabled={paying} onClick={() => setConfirmingCancel(true)}>Cancel {name}</Button>
                    </ManageRow>
                    {yearly && lowerPlans.length === 0 && (
                      <ManageRow
                        title="Want to pay yearly?"
                        desc={`Yearly is ${yearly}, GST included${saving ? `, ${saving}% less than paying monthly` : ''}. Cancel ${name}, then choose yearly ${until ? `after ${until}` : 'once this period ends'}.`}
                      />
                    )}
                  </>
                )}
              </ul>
            </FinoraCard>
          </section>
        )}

        {/* Someone who has never paid here has nothing to look for. */}
        {(payments.length > 0 || (historyFailed && !entries) || manageable) && (
          <PaymentHistory
            payments={payments} subscription={subscription} failed={historyFailed && !entries} onRetry={() => void refetchHistory()}
            busyIds={invoiceBusyIds} onView={(id) => void viewInvoice(id)} onDownload={(id) => void downloadInvoice(id)}
          />
        )}

        <nav aria-label="More about billing" className="flex flex-wrap gap-x-6 border-t border-border pt-2.5">
          <Link to="/refund-policy" className={FOOT_LINK}>Refund policy</Link>
          <Link to="/help" className={FOOT_LINK}>Billing help</Link>
          <Link to="/app/referrals" className={FOOT_LINK} onClick={() => trackNavigation('referrals', 'contextual')}>Invite friends</Link>
        </nav>
      </div>

      {confirmingCancel && (
        <ConfirmDialog
          title={`Cancel ${name}?`}
          message={situation === 'past-due'
            ? `Your last payment didn’t go through, so you move to Free straight away and the payment won’t be tried again. Everything you’ve added stays. This can’t be undone, but you can get ${name} again any time.`
            : `You keep ${name} until ${until ?? 'the end of the period you’ve paid for'}, then move to Free. ${renewsToday
            ? 'Today’s payment may have started already. If it has, it can still go through.' : 'You won’t be charged again.'}${
            cancelIsFinal ? ' This can’t be undone, because your renewal is so close.' : ''}`}
          confirmLabel={`Cancel ${name}`}
          cancelLabel={`Keep ${name}`}
          danger
          busy={cancelMutation.isPending}
          onConfirm={() => cancelMutation.mutate()}
          onCancel={() => setConfirmingCancel(false)}
        />
      )}

      {confirmingPause && (
        <ConfirmDialog
          title={`Pause ${name}?`}
          message={`Payments stop and ${name} features turn off straight away${until ? `, even though you’ve paid until ${until}` : ''}. You won’t need to enter your payment details again to resume.`}
          confirmLabel="Pause"
          busy={pauseMutation.isPending}
          onConfirm={() => pauseMutation.mutate()}
          onCancel={() => setConfirmingPause(false)}
        />
      )}

      {confirmingCancelPendingOrder && (
        <ConfirmDialog
          title="Cancel this unfinished payment?"
          message="You can then choose a plan again."
          confirmLabel="Cancel payment"
          cancelLabel="Go back"
          danger
          busy={cancelPendingOrderMutation.isPending}
          onConfirm={() => cancelPendingOrderMutation.mutate()}
          onCancel={() => setConfirmingCancelPendingOrder(false)}
        />
      )}
    </div>
  );
}
