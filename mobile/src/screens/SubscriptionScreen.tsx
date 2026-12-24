import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { billingApi } from '../api/endpoints';
import { PaywallScreen } from './PaywallScreen';
import { MySubscriptionScreen } from './MySubscriptionScreen';
import { PlusOpening } from '../components/PlusOpening';

/** Subscription billing V4. The one route MoreScreen's Subscription row points at -- that menu
 *  maps each destination to a single fixed screen with no conditional-destination support (checked
 *  against the real file), so it can't route to PaywallScreen or MySubscriptionScreen depending on
 *  subscription state by itself. This picks between the two internally instead. */
export function SubscriptionScreen() {
  const { data: subscription, isLoading } = useQuery({
    queryKey: ['my-subscription'],
    queryFn: () => billingApi.mySubscription(),
  });

  // The full-screen moment after paying for Plus. Held here, not in PaywallScreen: that screen goes
  // away the moment the subscription shows as active, which is exactly when the moment opens.
  const [opening, setOpening] = useState(false);

  if (isLoading) return null;
  return (
    <>
      {subscription?.hasBillingSubscription
        ? <MySubscriptionScreen />
        : <PaywallScreen onPlusPaid={() => setOpening(true)} onPlusNotConfirmed={() => setOpening(false)} />}
      {opening && (
        <PlusOpening
          confirmed={subscription?.planCode === 'PLUS' && subscription.hasBillingSubscription}
          renewsOn={subscription?.autoRenew ? subscription.renewalDate : null}
          onClose={() => setOpening(false)}
        />
      )}
    </>
  );
}
