import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { billingApi, type MySubscription } from '../api/endpoints';
import { reportHandledError } from './monitoring';
import { purchasePlan, purchaseFailure } from './revenueCat';
import { useSingleFlight } from './useSingleFlight';

const CHECK_LIMIT_MS = 8000;
const CHECK_EVERY_MS = 2000;
const CHECK_FOR_MS = 30_000;

/**
 * Waits for the server to say the plan is on. Only its verified RevenueCat webhook turns a plan on,
 * never the store's purchase sheet closing, and the two race. Same 2 s / 30 s as the web's
 * useActivationPoll.
 *
 * Returns the active subscription, or null when time ran out or the screen closed. A check that fails
 * (a dropped connection) saw nothing and is tried again: the customer has paid, so it is not a failed
 * purchase.
 */
async function pollForActivation(planCode: string, isCancelled: () => boolean): Promise<MySubscription | null> {
  const deadline = Date.now() + CHECK_FOR_MS;
  while (Date.now() < deadline && !isCancelled()) {
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
    if (isCancelled()) return null;
    // Not left to the request's own 30-second limit: one that hangs must neither use up the whole wait
    // nor hold the screen past the deadline. An app that comes back after the deadline still gets one.
    const limit = Math.max(Math.min(CHECK_LIMIT_MS, deadline - Date.now()), CHECK_EVERY_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = await Promise.race([
      billingApi.mySubscription().catch(() => null),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), limit); }),
    ]);
    clearTimeout(timer);
    if (current?.planCode === planCode && current.hasBillingSubscription) return current;
  }
  return null;
}

/** Buying a plan from the phone's store, and waiting for it to be on. */
export function usePlanPurchase({ onPaid, onNotConfirmed }: {
  /** The store took the payment. Nothing is on yet. */
  onPaid: (planCode: string) => void;
  /** Time ran out before the server said the plan is on. */
  onNotConfirmed: () => void;
}) {
  const queryClient = useQueryClient();
  const singleFlight = useSingleFlight();
  const [buying, setBuying] = useState<'PLUS' | 'PREMIUM' | null>(null);
  const [activatingPlanCode, setActivatingPlanCode] = useState<string | null>(null);
  /** Paid for, or ordered, and not on yet. Held until this screen closes, so nobody pays twice. */
  const [waiting, setWaiting] = useState<{ planCode: string; why: 'slow' | 'store' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const buy = (planCode: 'PLUS' | 'PREMIUM') => singleFlight(async () => {
    setError(null);
    setBuying(planCode);
    try {
      await purchasePlan(planCode, 'MONTHLY');
    } catch (e) {
      if (!mounted.current) return;
      setBuying(null);
      const store = Platform.OS === 'ios' ? 'the App Store' : 'Google Play';
      switch (purchaseFailure(e)) {
        case 'cancelled': return;
        case 'pending': setWaiting({ planCode, why: 'store' }); return;
        case 'owned':
          setError(`This phone’s ${Platform.OS === 'ios' ? 'App Store' : 'Google Play'} account already has this plan. Tap Restore purchases to use it here.`);
          return;
        case 'offline': setError(`Can’t reach ${store}. Check your connection and try again.`); return;
        default:
          reportHandledError(e, 'subscription:purchase');
          setError('We couldn’t complete your purchase. Please try again.');
          return;
      }
    }
    if (mounted.current) {
      setActivatingPlanCode(planCode);
      onPaid(planCode);
      const active = await pollForActivation(planCode, () => !mounted.current);
      if (mounted.current) {
        if (active) {
          queryClient.setQueryData(['my-subscription'], active);
        } else {
          setWaiting({ planCode, why: 'slow' });
          onNotConfirmed();
        }
        setActivatingPlanCode(null);
        setBuying(null);
      }
    }
    // Also after the screen has closed: the rest of the app reads these.
    void queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
    void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
  });

  return { buy, buying, activatingPlanCode, waiting, error };
}
