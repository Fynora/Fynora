import type { BillingHistoryEntry, MySubscription } from '../api/endpoints';
import { fmtDate, withSep } from './format';
import { visiblePlanName } from './planDisplay';

/**
 * What the Subscription screen says about a plan: which situation it is in, the sentence that states
 * it, and the period line under it. Pure, so every situation is tested without rendering the screen.
 *
 * The phone's copy of frontend/src/pages/billing/billingStatus.ts, with the same sentences. It differs
 * where the phone cannot do what the website can: an unfinished website payment is not continued here,
 * a website plan's card, change and cancel are on the website, and an iPhone may not sell Plus yet.
 */

/** List prices, GST included, by plan and billing cycle. billingStatus.test.ts holds them to the web's plans.ts. */
export const LIST_PRICES: Record<string, { MONTHLY: number; YEARLY: number }> = {
  PLUS: { MONTHLY: 249, YEARLY: 1999 },
  PREMIUM: { MONTHLY: 799, YEARLY: 8000 },
};

/** The same rows as the web's PLUS_ADDS (frontend/src/pages/landing/plans.ts). */
export const PLUS_ADDS: { label: string; free: string; plus: string }[] = [
  { label: 'Accounts', free: '2', plus: 'No limit' },
  { label: 'Statement length', free: 'Up to one month', plus: 'More than one month' },
  { label: 'Advanced reports', free: 'No', plus: 'Yes' },
  { label: 'Statement summary PDF', free: 'No', plus: 'Yes' },
  { label: 'Ask Fyn', free: 'Small daily limit', plus: 'No daily limit (fair use)' },
];

/** Accounts a Free plan covers. AccountService.FREE_ACCOUNT_LIMIT on the server. */
export const FREE_ACCOUNT_LIMIT = 2;

export type Situation =
  | 'activating' | 'slow' | 'grant' | 'unfinished' | 'free'
  | 'comp' | 'paused' | 'past-due' | 'ending' | 'active';

export interface StatusInput {
  subscription: MySubscription;
  payments: BillingHistoryEntry[];
  /** False when the payments could not be loaded: an older, dearer price would then go unseen. */
  paymentsKnown?: boolean;
  /** Accounts that count towards the Free limit; null while not known. */
  accountCount: number | null;
  /** The plan just paid for, until the server confirms it. */
  activatingPlanCode: string | null;
  /** Paid, but not confirmed in time. */
  slowActivation: boolean;
  /** Google Play or the App Store has the order but not the money yet (a slow payment method). */
  waitingForStore?: boolean;
  /** False where this app may not sell Plus: an iPhone while lib/iosPurchases.ts is off. */
  sellsPlus: boolean;
  now?: Date;
}

export interface Period {
  start: string;
  startNote: string;
  end: string;
  endNote: string;
  today: string;
  /** How far through the period today is, 0 to 100. */
  percent: number;
}
export interface Fact { value: string; note: string; warn?: boolean }
export interface BillingStatus {
  situation: Situation;
  say: string;
  sub: string;
  period: Period | null;
  facts: Fact[];
}

/** The plan's name as a person should see it, from its code alone. */
export const planNameOf = (code: string) => visiblePlanName(code, code.charAt(0) + code.slice(1).toLowerCase());

export const money = (amount: number, currency = 'INR') =>
  (currency === 'INR' ? '₹' : `${currency} `) + amount.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2,
  });

/** Today's list price of a plan on a cycle, or null when either is not known. */
function listPrice(planCode: string, billingCycle: string | null): number | null {
  return billingCycle === 'MONTHLY' || billingCycle === 'YEARLY' ? LIST_PRICES[planCode]?.[billingCycle] ?? null : null;
}

/** "month" or "year", or null when the cycle is not known. */
function cycleWord(billingCycle: string | null): 'month' | 'year' | null {
  return billingCycle === 'YEARLY' ? 'year' : billingCycle === 'MONTHLY' ? 'month' : null;
}

/** The local calendar day of an API date (a date-only value is a day, not an instant). */
function dayOf(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const parsed = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** "3 January", with the year when it is not this one's or the next few months'. Never wraps. */
export function longDay(value: string, now: Date = new Date()): string {
  const day = dayOf(value);
  if (!day) return '';
  const months = (day.getFullYear() - now.getFullYear()) * 12 + day.getMonth() - now.getMonth();
  const withYear = Math.abs(months) > 6;
  return day.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).replace(/ /g, '\u00a0');
}

/** Whether a renewal date is still ahead (today counts). */
export function isAhead(value: string | null, now: Date = new Date()): boolean {
  const day = value ? dayOf(value) : null;
  return !!day && day >= startOfDay(now);
}

export const isStore = (s: MySubscription) => s.paymentProvider === 'REVENUECAT';
const storeName = (s: MySubscription) =>
  s.storePlatform === 'IOS' ? 'the App Store' : s.storePlatform === 'ANDROID' ? 'Google Play' : 'the App Store or Google Play';

/** "Visa ending 4242", or null when the subscription is not paid by card. */
function cardName(s: MySubscription): string | null {
  const last4 = s.paymentMethod?.cardLast4;
  return last4 ? `${s.paymentMethod?.cardNetwork ?? 'Card'} ending ${last4}` : null;
}

export function situationOf({ subscription: s, activatingPlanCode, slowActivation, waitingForStore }: StatusInput): Situation {
  if (s.planCode === 'FREE') {
    // Paid and waiting comes first: nothing may offer to pay again, or call the payment unfinished.
    if (activatingPlanCode) return 'activating';
    if (slowActivation || waitingForStore) return 'slow';
    if (s.freeGrant) return 'grant';
    return s.pendingOrder ? 'unfinished' : 'free';
  }
  // A paid tier with no billing behind it: Fynora's team gave it, and nothing is ever charged.
  if (!s.hasBillingSubscription) return 'comp';
  if (s.status === 'PAUSED') return 'paused';
  if (s.status === 'PAST_DUE') return 'past-due';
  return s.autoRenew ? 'active' : 'ending';
}

function lastPaid(payments: BillingHistoryEntry[]): BillingHistoryEntry | null {
  return payments.filter((p) => p.status === 'SUCCESS')
    .reduce<BillingHistoryEntry | null>((latest, p) => (!latest || p.createdAt > latest.createdAt ? p : latest), null);
}

/**
 * The next charge, or null when it cannot be stated. The API carries no price per subscriber, so this
 * is today's list price -- unless the last payment was higher than that, which means an older, dearer
 * price: naming the list price would then promise less than the next charge.
 */
export function nextCharge(s: MySubscription, payments: BillingHistoryEntry[]): string | null {
  const changesTo = s.pendingChange?.toPlanCode;
  const price = listPrice(changesTo ?? s.planCode, s.billingCycle);
  if (price === null) return null;
  const paid = lastPaid(payments);
  return !changesTo && paid && paid.amount > price ? null : money(price);
}

function periodOf(input: StatusInput, endNote: string): Period | null {
  const { subscription: s, payments, now = new Date() } = input;
  const paid = lastPaid(payments);
  // A store's payments are not in this history, so its period has no known start.
  if (!paid || !s.renewalDate || isStore(s)) return null;
  const [start, end, today] = [dayOf(paid.createdAt), dayOf(s.renewalDate), startOfDay(now)];
  if (!start || !end || start >= end || today < start || today > end) return null;
  // The payment that began this period was refunded, or this one is from before a pause.
  if (payments.some((p) => p.status === 'REFUNDED' && p.createdAt > paid.createdAt)) return null;
  const days = (end.getTime() - start.getTime()) / 86_400_000;
  if (days > (s.billingCycle === 'MONTHLY' ? 35 : 370)) return null;
  return {
    start: longDay(paid.createdAt, now), startNote: `Paid ${money(paid.amount, paid.currency)}`,
    end: longDay(s.renewalDate, now), endNote,
    today: withSep(today.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })),
    percent: Math.round(((today.getTime() - start.getTime()) / (end.getTime() - start.getTime())) * 100),
  };
}

const sentences = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' ');

/** Where a free plan came from. A pass gives Plus to the person who sent it and the one who used it. */
const GRANT_REASONS = {
  REFERRAL: 'A reward for inviting friends.',
  ADMIN_GIFT: 'A gift from Fynora.',
  SEALED_PASS: 'It came from a sealed pass.',
};

export function billingStatus(input: StatusInput): BillingStatus {
  const { subscription: s, payments, accountCount, activatingPlanCode, now = new Date() } = input;
  const situation = situationOf(input);
  const name = visiblePlanName(s.planCode, s.planName);
  const ahead = isAhead(s.renewalDate, now);
  const day = s.renewalDate ? longDay(s.renewalDate, now) : null;
  const store = isStore(s) ? storeName(s) : null;
  const card = cardName(s);
  const grantName = s.freeGrant ? visiblePlanName(s.freeGrant.planCode, s.freeGrant.planName) : null;
  const grantUntil = s.freeGrant ? longDay(s.freeGrant.endsAt, now) : null;
  // A free plan on top of a paid one, worth a line only when it reads as a different plan.
  const alsoFree = grantName && grantName !== name && `You also have ${grantName} free until ${grantUntil}.`;
  const base = { situation, period: null, facts: [] as Fact[] };

  switch (situation) {
    case 'activating':
      return { ...base, say: `Activating your ${planNameOf(activatingPlanCode!)} plan…`, sub: 'This usually takes a few seconds.' };
    case 'slow':
      return {
        ...base, say: input.waitingForStore ? 'Your payment isn’t confirmed yet.' : 'We’re still turning on your plan.',
        sub: input.waitingForStore ? 'Your plan turns on once it is. You don’t need to pay again.'
          : 'You don’t need to pay again. Check back here in a few minutes.',
      };
    case 'grant':
      return {
        ...base, say: `You have ${grantName} free until ${grantUntil}.`,
        sub: sentences(
          GRANT_REASONS[s.freeGrant!.source],
          !s.pendingOrder && 'There is nothing to pay or cancel.', 'After that you move to Free.',
        ),
      };
    case 'unfinished': {
      const order = s.pendingOrder!;
      return {
        ...base, say: `Your ${visiblePlanName(order.planCode, order.planName)} payment isn’t finished.`,
        sub: 'Already paid? Don’t pay again. This goes away once your payment is confirmed.',
      };
    }
    case 'free': {
      // No price, no list of what Plus adds and nowhere else to buy it: see lib/iosPurchases.ts.
      const unsold = 'You can’t buy Plus in this app right now. Your current plan’s features keep working.';
      if (accountCount === null) {
        return { ...base, say: 'You’re on Free.', sub: input.sellsPlus ? `Free covers ${FREE_ACCOUNT_LIMIT} accounts. Plus has no limit.` : unsold };
      }
      if (accountCount > FREE_ACCOUNT_LIMIT) {
        return {
          ...base, say: `You’re on Free. You have ${accountCount} accounts.`,
          sub: `Free covers ${FREE_ACCOUNT_LIMIT}, so you can’t add more. ${input.sellsPlus ? 'Plus has no limit.' : unsold}`,
        };
      }
      return {
        ...base, say: `You’re on Free. You’ve added ${accountCount} of ${FREE_ACCOUNT_LIMIT} accounts.`,
        sub: !input.sellsPlus ? unsold : accountCount === FREE_ACCOUNT_LIMIT ? 'Plus lets you add more.' : 'Plus has no limit.',
      };
    }
    case 'comp':
      return { ...base, say: `You have ${name}, free of charge.`, sub: sentences('There is nothing to pay or cancel.', alsoFree) };
    case 'paused':
      return {
        ...base, say: `${name} is paused. Nothing is being charged.`,
        sub: sentences(
          store ? `${name} features are off. Manage it in ${store}.`
            : `${name} features are off until you resume. You won’t need to enter your payment details again. To cancel instead, resume first.`,
          alsoFree,
        ),
      };
    case 'past-due': {
      const paid = lastPaid(payments);
      const missed = payments.filter((p) => isRetrying(p, s, payments))
        .reduce<string | null>((first, p) => (!first || p.createdAt < first ? p.createdAt : first), null);
      const check = store ? `Check your payment details in ${store}.`
        : card ? `Check that ${card} can be charged, or use another card on the Fynora website.`
          : 'Check that the bank account or UPI app you pay from can be charged.';
      return {
        ...base, say: 'Your last payment didn’t go through.',
        sub: sentences(`You still have ${name}, and the payment will be tried again.`, check, 'If it keeps failing, you move to Free.', alsoFree),
        facts: store ? [] : [
          ...(missed ? [{ value: fmtDate(missed) ?? '', note: 'Payment failed', warn: true }] : []),
          ...(paid ? [{ value: fmtDate(paid.createdAt) ?? '', note: `Last successful payment, ${money(paid.amount, paid.currency)}` }] : []),
        ],
      };
    }
    case 'ending': {
      const after = 'Then you move to Free. Everything you’ve added stays, but you can’t add accounts while you have '
        + `${FREE_ACCOUNT_LIMIT} or more.`;
      return {
        ...base,
        say: !day ? `${name} is set to end. You won’t be charged again.`
          : `${name} ${ahead ? 'ends' : 'was set to end'} on ${day}. You won’t be charged again.`,
        sub: sentences(
          after,
          store ? `Manage it in ${store}.`
            : s.autoRenewResumable ? 'You can undo this on the Fynora website.'
              : `It’s too late to undo this, but you can get ${name} again once it ends.`,
          alsoFree,
        ),
        period: periodOf(input, `${name} ends`),
      };
    }
    case 'active': {
      const every = cycleWord(s.billingCycle);
      const renews = every ? `Renews every ${every} until you cancel.` : 'Renews until you cancel.';
      if (store) {
        return {
          ...base,
          say: day && ahead ? `${name} renews on ${day} through ${store}.` : `You have ${name} through ${store}.`,
          sub: sentences('Change or cancel it there. Your receipts are there too.', alsoFree),
        };
      }
      const charge = input.paymentsKnown === false ? null : nextCharge(s, payments);
      const paid = lastPaid(payments);
      const changesTo = s.pendingChange && visiblePlanName(s.pendingChange.toPlanCode, s.pendingChange.toPlanName);
      return {
        ...base,
        say: day && ahead ? `${name} renews on ${day}${charge ? ` for ${charge}` : ''}.` : `You have ${name}.`,
        sub: sentences(
          s.pendingChange && (changesTo !== name
            ? `It changes to ${changesTo} on ${longDay(s.pendingChange.effectiveAt, now)}.`
            : `The new price starts on ${longDay(s.pendingChange.effectiveAt, now)}.`),
          day && !ahead && `The renewal was due on ${day}.`,
          charge ? (day && ahead) && 'GST included.' : paid && `Your last payment was ${money(paid.amount, paid.currency)}.`,
          card && `Paid with ${card}.`, renews, alsoFree,
        ),
        period: periodOf(input, charge ? `Next payment, ${charge}` : 'Next payment'),
      };
    }
  }
}

/**
 * A renewal the provider is still trying to collect. The server keeps such a row as PENDING for good
 * once a later attempt succeeds, so PENDING alone does not say it will be tried again.
 */
function isRetrying(p: BillingHistoryEntry, s: MySubscription, payments: BillingHistoryEntry[]): boolean {
  const paid = lastPaid(payments);
  return p.status === 'PENDING' && s.status === 'PAST_DUE' && (!paid || p.createdAt > paid.createdAt);
}

export function paymentStatus(p: BillingHistoryEntry, s: MySubscription, payments: BillingHistoryEntry[]): { text: string; bad: boolean } {
  if (p.status === 'SUCCESS') return { text: 'Paid', bad: false };
  if (p.status === 'REFUNDED') return { text: 'Refunded', bad: false };
  // Each try leaves its own row, and only the newest one is still to be tried again.
  const newest = !payments.some((other) => other.status === 'PENDING' && other.createdAt > p.createdAt);
  return { text: newest && isRetrying(p, s, payments) ? 'Failed, will be tried again' : 'Failed', bad: true };
}
