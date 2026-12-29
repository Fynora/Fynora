import { Check, Plus } from 'lucide-react';
import { AccountWindow } from '../../components/AccountWindow';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import type { Account } from '../../types';
import { offerHeadline, useBillingOffers } from '../landing/offers';
import { PLANS, priceForCycle } from '../landing/plans';
import { FREE_ACCOUNT_LIMIT } from '../billing/billingStatus';

/** Each one is in Plus's list in plans.ts. */
const ADDS: [string, string][] = [
  ['As many accounts as you have', 'Free stops at two.'],
  ['Statements longer than a month', 'Bring in a whole year from one file.'],
  ['Advanced reports', 'Trends, top merchants, one year against another.'],
];

/** The prices plans.ts has, or the offer that is running in place of them. */
function Price() {
  const running = offerHeadline(useBillingOffers(), 'PLUS', 'Plus');
  if (running) return <p className="text-sm text-muted"><b className="font-semibold text-ink">{running.label}, until {running.lastDay}.</b> {running.text}. GST included.</p>;
  const plus = PLANS.find((p) => p.id === 'plus')!;
  return (
    <p className="text-sm text-muted">
      <b className="font-display text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink">{priceForCycle(plus, 'monthly').amount}</b>
      {' '}a month, or {priceForCycle(plus, 'yearly').amount} a year. GST included.
    </p>
  );
}

/** Someone who left Plus keeps every account they had, so more than Free adds is not "full". */
const more = (count: number) => `${count} accounts. Free adds up to ${FREE_ACCOUNT_LIMIT}.`;

/** Under the accounts of someone on Free who has used every place. */
export function PlusOffer({ accounts, onPlans }: { accounts: Account[]; onPlans: () => void }) {
  return (
    <GlassPanel aria-labelledby="plus-offer-title" className="[overflow-wrap:anywhere]">
      <div aria-hidden="true" className="acct-places">
        {accounts.slice(0, 4).map((a) => <BankLogo key={a.id} bank={a.bank} size={34} />)}
        <i><Plus size={16} /></i><i /><i />
      </div>
      <h2 id="plus-offer-title" className="mt-3.5 font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-ink">Bring in the rest of your accounts</h2>
      <p className="mt-1 text-sm text-muted">
        {accounts.length > FREE_ACCOUNT_LIMIT ? more(accounts.length) : 'Both of your Free places are in use.'} Plus has no limit, so your net worth can count everything.
      </p>
      <ul className="my-4 grid gap-2.5 text-sm">
        {ADDS.map(([title, text]) => (
          <li key={title} className="grid grid-cols-[18px_minmax(0,1fr)] gap-2.5 text-ink">
            <Check size={18} aria-hidden="true" className="mt-0.5" />
            <span><b className="block font-semibold">{title}</b><span className="text-muted">{text}</span></span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t border-ink/10 pt-4">
        <div className="min-w-0 flex-[1_1_14rem]"><Price /></div>
        <button type="button" onClick={onPlans} className="cover-action is-main justify-center md:!w-auto">See Plus</button>
      </div>
    </GlassPanel>
  );
}

/** In place of adding one more, on Free with every place used. */
export function PlusWindow({ accounts, onPlans, onClose }: { accounts: Account[]; onPlans: () => void; onClose: () => void }) {
  // The server can refuse before the page has read the account another tab added, so never fewer than two.
  const over = accounts.length > FREE_ACCOUNT_LIMIT;
  return (
    <AccountWindow title={over ? 'Add another account with Plus' : 'Add a third account with Plus'} onClose={onClose}>
      <p className="mt-2 text-sm text-ink">{over ? more(accounts.length) : 'Free holds two bank accounts, cards or wallets. You have two.'} Investments don't count.</p>
      <ul className="my-4 grid gap-2.5 text-sm font-semibold text-ink">
        {ADDS.map(([title]) => <li key={title} className="grid grid-cols-[18px_minmax(0,1fr)] gap-2.5"><Check size={18} aria-hidden="true" className="mt-0.5" />{title}</li>)}
      </ul>
      <Price />
      <p className="mt-2 text-[13px] text-muted">On Free you can still import statements into the {over ? 'ones' : 'two'} you have.</p>
      <div className="mt-5 flex justify-end gap-2.5">
        <button type="button" onClick={onClose} className="cover-action !w-auto">Not now</button>
        <button type="button" onClick={onPlans} className="cover-action is-main !w-auto">See Plus</button>
      </div>
    </AccountWindow>
  );
}
