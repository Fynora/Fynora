import { FinoraCard, Button } from '../../design-system';
import type { BillingOffer } from '../../api/endpoints';
import { isPlanVisible } from '../../lib/planDisplay';
import { PLANS, PLUS_ADDS, priceForCycle, yearlySavingsPct, type BillingCycle, type Plan } from '../landing/plans';
import { offerDisplay, offerFor } from '../landing/offers';

const CYCLES: { code: BillingCycle; label: string }[] = [
  { code: 'monthly', label: 'Monthly' },
  { code: 'yearly', label: 'Yearly' },
];

/** What Plus adds to Free, and the button that buys it. Shown only to someone on Free. */
export function PlusOffer({ cycle, onCycle, offers, disabled, onBuy }: {
  cycle: BillingCycle;
  onCycle: (cycle: BillingCycle) => void;
  offers: BillingOffer[];
  disabled: boolean;
  onBuy: (planCode: string) => void;
}) {
  const plans = PLANS.filter((p) => p.id !== 'free' && isPlanVisible(p.id));
  return (
    <section aria-labelledby="plus-adds">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 id="plus-adds" className="text-lg font-bold font-display text-ink">What Plus adds</h2>
        <div role="group" aria-label="How often you pay" className="inline-flex rounded-lg border border-border bg-bg p-1">
          {CYCLES.map((c) => (
            <button
              key={c.code} type="button" aria-pressed={cycle === c.code} onClick={() => onCycle(c.code)}
              className={`min-h-[40px] px-3.5 rounded-md text-sm font-semibold border transition-colors ${
                cycle === c.code ? 'bg-card border-border text-ink shadow-card' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <FinoraCard padding="none" className="overflow-hidden md:grid md:grid-cols-[minmax(0,1fr)_17rem]">
        <table className="w-full text-sm text-left">
          <thead>
            <tr className="border-b border-border text-ink">
              <td className="px-4 md:px-5 py-3" />
              <th scope="col" className="px-4 md:px-5 py-3 font-semibold">Free</th>
              <th scope="col" className="px-4 md:px-5 py-3 font-semibold">Plus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {PLUS_ADDS.map((row) => (
              <tr key={row.label} className="align-top">
                <th scope="row" className="px-4 md:px-5 py-3 font-medium text-muted">{row.label}</th>
                <td className="px-4 md:px-5 py-3 text-ink">{row.free}</td>
                <td className="px-4 md:px-5 py-3 text-ink font-semibold">{row.plus}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="border-t md:border-t-0 md:border-l border-border divide-y divide-border flex flex-col">
          {plans.map((plan) => (
            <Buy key={plan.id} plan={plan} cycle={cycle} offer={offerFor(offers, plan.id, cycle)} disabled={disabled} onBuy={onBuy} />
          ))}
        </div>
      </FinoraCard>
      <p className="text-sm text-muted mt-3">Imports, categories, budgets, goals and standard reports are on both plans.</p>
    </section>
  );
}

function Buy({ plan, cycle, offer, disabled, onBuy }: {
  plan: Plan; cycle: BillingCycle; offer: BillingOffer | undefined; disabled: boolean; onBuy: (planCode: string) => void;
}) {
  const price = priceForCycle(plan, cycle);
  const every = cycle === 'yearly' ? 'year' : 'month';
  const shown = offer ? offerDisplay(offer) : null;
  const saving = yearlySavingsPct(plan);
  const amount = shown?.amount ?? price.amount;
  const compare = cycle === 'yearly'
    ? saving && `${saving}% less than paying monthly.`
    : `${priceForCycle(plan, 'yearly').amount} if you pay yearly.`;
  return (
    <div className="flex flex-1 flex-col gap-1.5 p-5">
      {plan.id !== 'plus' && <p className="text-sm font-semibold text-ink">{plan.name}. {plan.promise}</p>}
      {shown && (
        <p data-testid={`plan-offer-${plan.id}`} className="self-start text-xs font-semibold rounded px-2 py-0.5 bg-warning-bg text-warning">
          {shown.badge}
        </p>
      )}
      <p data-testid={`plan-price-${plan.id}`} className="font-display text-3xl font-extrabold tracking-tight text-ink">
        {amount}{shown && <>{' '}<s className="text-base font-semibold text-muted">{shown.regular}</s></>}
        {' '}<span className="font-sans text-sm font-medium tracking-normal text-muted">a {every}</span>
      </p>
      <p className="text-sm text-muted">{shown ? `${shown.note}.` : compare} GST included.</p>
      <p className="text-sm text-muted">Renews every {every} until you cancel.</p>
      <div className="mt-auto pt-3">
        <Button className="w-full min-h-[44px] !text-sm" disabled={disabled} onClick={() => onBuy(plan.id.toUpperCase())}>
          Get {plan.name} for {amount}
        </Button>
      </div>
    </div>
  );
}
