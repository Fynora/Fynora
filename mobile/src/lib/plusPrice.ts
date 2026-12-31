import { Platform } from 'react-native';
import { LIST_PRICES, money } from './billingStatus';
import { IOS_PURCHASES_ENABLED } from './iosPurchases';
import { usePlusOffer } from './planOffer';

/** Whether this phone can sell Plus. Where it cannot, no price and no way to buy may be shown. */
export const sellsPlus = () => Platform.OS !== 'ios' || IOS_PURCHASES_ENABLED;

export interface PlusPrice {
  /** "₹249", or the first month's price while Google Play has an offer for this customer. */
  amount: string;
  /** What the amount is for. */
  text: 'a month' | 'for your first month';
  /** The running offer's name and last day. */
  label: string | null;
  /** What every month after the first costs, when it is not the amount. */
  then: string | null;
}

/** What Plus costs on this phone, by the month: the phone sells no yearly plan. */
export function usePlusPrice(): PlusPrice {
  // Play's own first-month price, only when Play would charge it to this customer. Buying takes that
  // same option, so the price shown is the one paid.
  const offer = usePlusOffer();
  if (!offer) return { amount: money(LIST_PRICES.PLUS.MONTHLY), text: 'a month', label: null, then: null };
  return {
    amount: offer.offerPrice, text: 'for your first month', then: offer.regularPrice,
    label: offer.label && offer.lastDay ? `${offer.label} · ends ${offer.lastDay}` : offer.label,
  };
}
