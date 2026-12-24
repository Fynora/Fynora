import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import type { BillingOffer } from '../../../api/endpoints';
import { offerDisplay, offerFor, useBillingOffers } from '../offers';
import {
  INTENDED_BILLING_CYCLE_KEY, PRICING_CARDS, priceForCycle, yearlySavingsPct, type BillingCycle,
} from '../plans';
import { homeCopy } from './homeCopy';
import { SplitHeading } from './SplitHeading';

const CYCLES: { code: BillingCycle; label: string }[] = [
  { code: 'monthly', label: homeCopy.billing.monthly },
  { code: 'yearly', label: homeCopy.billing.yearly },
];

/**
 * A live offer where the price goes: the offer price, the regular price struck through, and what
 * it costs after the first period. The figures come from the server (offers.ts), the same rows the
 * checkout charges from, so the card cannot advertise an offer the checkout will not honour.
 *
 * Its price is marked `data-price="offer"`. With the film on, a plain price (`data-price=""`)
 * counts from one cycle's figure to the other's; an offer's never does, and neither does the
 * change between an offer and a plain price: the whole block is swapped at once.
 */
function OfferPrice({ offer, includesGst }: { offer: BillingOffer; includesGst: boolean }) {
  const shown = offerDisplay(offer);
  return (
    <>
      <p className="hf-pill" data-testid={`offer-badge-${offer.planCode.toLowerCase()}`}>
        {shown.badge}
      </p>
      <p className="hf-price">
        <span data-price="offer">{shown.amount}</span> <s>{shown.regular}</s>
        <small>{shown.cadence}</small>
      </p>
      <p className="hf-price-note">{shown.note}</p>
      {includesGst && <p className="hf-price-note">{homeCopy.billing.inclGst}</p>}
    </>
  );
}

/**
 * The plans on the public page, Free and Plus (PRICING_CARDS in plans.ts). Every figure is the
 * plan's own price, the price in its note, or a live offer from the server: the cycle buttons only
 * choose which of those is shown. Buying happens inside the app, so each card's one link is the
 * page's sign-up link.
 *
 * No plan is called the most popular, because nothing measures which plan people pick. There is no
 * comparison table either: each card lists what its plan has.
 *
 * The chosen cycle is saved on every change so the app's billing page can start on it after
 * sign-up (see INTENDED_BILLING_CYCLE_KEY). A browser that blocks storage throws on the read of
 * `localStorage` itself, so the whole statement sits inside the `try`.
 */
export function PricingSection() {
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const offers = useBillingOffers();

  useEffect(() => {
    try {
      localStorage.setItem(INTENDED_BILLING_CYCLE_KEY, cycle);
    } catch {
      // Storage is blocked: the buttons still work for this visit, the choice just does not carry
      // over to the app.
    }
  }, [cycle]);

  return (
    <section id="pricing" className="hf-section">
      <div className="hf-wrap">
        <SplitHeading>{homeCopy.pricingHeading}</SplitHeading>
        <div className="hf-cycle" role="group" aria-label={homeCopy.billing.name}>
          {CYCLES.map((c) => (
            <button key={c.code} type="button" aria-pressed={cycle === c.code} onClick={() => setCycle(c.code)}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="hf-plans">
          {PRICING_CARDS.map((plan) => {
            const available = plan.availability === 'available';
            const price = priceForCycle(plan, cycle);
            const offer = available ? offerFor(offers, plan.id, cycle) : undefined;
            const savings = cycle === 'yearly' ? yearlySavingsPct(plan) : null;
            return (
              <article key={plan.id} className="hf-plan" data-plan={plan.id}>
                <h3>{plan.name}</h3>
                {offer ? (
                  <OfferPrice offer={offer} includesGst={!!plan.priceIncludesGst} />
                ) : (
                  plan.price && (
                    <>
                      <p className="hf-price">
                        <span data-price="">{price.amount}</span>
                        <small>{price.cadence}</small>
                      </p>
                      {(price.note || savings) && (
                        <p className="hf-price-note">
                          {price.note && <span>{price.note}</span>}
                          {savings && <span className="hf-pill">{homeCopy.billing.save(savings)}</span>}
                        </p>
                      )}
                      {plan.priceIncludesGst && <p className="hf-price-note">{homeCopy.billing.inclGst}</p>}
                    </>
                  )
                )}
                <ul>
                  {plan.features.map((feature) => (
                    <li key={feature}>
                      <Check aria-hidden="true" size={17} />
                      {feature}
                    </li>
                  ))}
                </ul>
                {available && (
                  <Link to="/auth" className="hf-btn">
                    {homeCopy.cta}
                  </Link>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
