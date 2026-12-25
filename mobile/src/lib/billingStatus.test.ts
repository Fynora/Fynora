import { readFileSync } from 'fs';
import { join } from 'path';
import type { BillingHistoryEntry, MySubscription } from '../api/endpoints';
import {
  billingStatus, isAhead, LIST_PRICES, longDay, money, nextCharge, paymentStatus, PLUS_ADDS, type StatusInput,
} from './billingStatus';

const mockPremium = { visible: false };
jest.mock('./premiumVisibility', () => ({ get PREMIUM_PLAN_VISIBLE() { return mockPremium.visible; } }));

const now = new Date(2026, 11, 24, 15, 0);
const free: MySubscription = {
  planCode: 'FREE', planName: 'Free', billingCycle: null, status: 'ACTIVE', renewalDate: null, autoRenew: true,
  hasBillingSubscription: false, pendingChange: null, pendingOrder: null, paymentProvider: null, paymentMethod: null,
  autoRenewResumable: false, storePlatform: null,
};
const card = { cardLast4: '4242', cardNetwork: 'Visa', };
const plus: MySubscription = {
  ...free, planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', renewalDate: '2027-01-03',
  hasBillingSubscription: true, paymentProvider: 'RAZORPAY', paymentMethod: card,
};
const pay = (createdAt: string, overrides: Partial<BillingHistoryEntry> = {}): BillingHistoryEntry => ({
  id: createdAt, amount: 249, currency: 'INR', provider: 'RAZORPAY', status: 'SUCCESS', createdAt, ...overrides,
});
const december = pay('2026-12-03T06:30:00Z');
const of = (subscription: MySubscription, rest: Partial<StatusInput> = {}) => {
  const status = billingStatus({
    subscription, payments: [], accountCount: 2, activatingPlanCode: null, slowActivation: false, sellsPlus: true, now, ...rest,
  });
  const plain = (text: string) => text.replace(/\u00a0/g, ' ');
  return { ...status, say: plain(status.say), sub: plain(status.sub) };
};

describe('on Free', () => {
  it.each([
    [0, 'You’re on Free. You’ve added 0 of 2 accounts.', 'Plus has no limit.'],
    [1, 'You’re on Free. You’ve added 1 of 2 accounts.', 'Plus has no limit.'],
    [2, 'You’re on Free. You’ve added 2 of 2 accounts.', 'Plus lets you add more.'],
    [3, 'You’re on Free. You have 3 accounts.', 'Free covers 2, so you can’t add more. Plus has no limit.'],
    [null, 'You’re on Free.', 'Free covers 2 accounts. Plus has no limit.'],
  ])('with %s accounts', (accountCount, say, sub) => {
    expect(of(free, { accountCount })).toMatchObject({ situation: 'free', say, sub });
  });

  it('says so where the app may not sell Plus, with no price and nowhere else to buy it', () => {
    for (const accountCount of [0, 1, 2, 3, null]) {
      const { say, sub } = of(free, { accountCount, sellsPlus: false });
      expect(sub).toMatch(/You can’t buy Plus in this app right now\. Your current plan’s features keep working\.$/);
      expect(`${say} ${sub}`).not.toMatch(/₹|web|no limit|lets you/i);
    }
  });

  const order = { planCode: 'PLUS', planName: 'Plus', billingCycle: 'YEARLY' };
  it('warns against paying twice while a website payment is unfinished', () => {
    expect(of({ ...free, pendingOrder: order })).toMatchObject({
      situation: 'unfinished', say: 'Your Plus payment isn’t finished.',
      sub: 'Already paid? Don’t pay again. This goes away once your payment is confirmed.',
    });
  });

  it('has its own words for a payment the store has not confirmed', () => {
    expect(of(free, { waitingForStore: true })).toMatchObject({ situation: 'slow', say: 'Your payment isn’t confirmed yet.' });
  });

  it('never calls a payment unfinished once this page saw it go through', () => {
    expect(of({ ...free, pendingOrder: order }, { activatingPlanCode: 'PLUS' }).say).toBe('Activating your Plus plan…');
    expect(of({ ...free, pendingOrder: order }, { slowActivation: true }).sub).toMatch(/You don’t need to pay again/);
  });

  it('says where a free plan came from', () => {
    const grant = { planCode: 'PLUS', planName: 'Plus', endsAt: '2027-03-24T06:30:00Z', source: 'ADMIN_GIFT' as const };
    expect(of({ ...free, freeGrant: grant })).toMatchObject({
      situation: 'grant', say: 'You have Plus free until 24 March.',
      sub: 'A gift from Fynora. There is nothing to pay or cancel. After that you move to Free.',
    });
    expect(of({ ...free, freeGrant: { ...grant, source: 'REFERRAL' } }).sub).toMatch(/^A reward for inviting friends\./);
    expect(of({ ...free, freeGrant: { ...grant, source: 'SEALED_PASS' } }).sub).toMatch(/^It came from a sealed pass\. There is nothing to pay/);
    // An unfinished payment is something to pay or cancel.
    expect(of({ ...free, freeGrant: grant, pendingOrder: order }).sub).not.toMatch(/nothing to pay/);
  });

  it('shows a Premium reward as Plus while Premium is hidden', () => {
    const s = { ...free, freeGrant: { planCode: 'PREMIUM', planName: 'Premium', endsAt: '2027-03-24T06:30:00Z', source: 'REFERRAL' as const } };
    expect(of(s).say).toBe('You have Plus free until 24 March.');
    mockPremium.visible = true;
    expect(of(s).say).toBe('You have Premium free until 24 March.');
    mockPremium.visible = false;
  });
});

describe('a paid plan from the website', () => {
  it('says when it renews and for how much, with the period so far', () => {
    expect(of(plus, { payments: [december] })).toMatchObject({
      situation: 'active', say: 'Plus renews on 3 January for ₹249.',
      sub: 'GST included. Paid with Visa ending 4242. Renews every month until you cancel.',
      period: { startNote: 'Paid ₹249', endNote: 'Next payment, ₹249', today: '24 Dec', percent: 68 },
    });
  });

  it('uses the yearly price for a yearly subscriber, and gives the year of a far date', () => {
    expect(of({ ...plus, billingCycle: 'YEARLY', renewalDate: '2027-11-01' }).say).toBe('Plus renews on 1 November 2027 for ₹1,999.');
  });

  it('does not promise the list price to someone who last paid more', () => {
    const s = of(plus, { payments: [pay('2026-12-03T06:30:00Z', { amount: 399 })] });
    expect(s.say).toBe('Plus renews on 3 January.');
    expect(s.sub).toMatch(/^Your last payment was ₹399\. /);
    expect(s.period?.endNote).toBe('Next payment');
  });

  it('states the regular price after a cheaper first period', () => {
    expect(nextCharge(plus, [pay('2026-12-03T06:30:00Z', { amount: 125 })])).toBe('₹249');
  });

  it('names no amount while the payments could not be loaded', () => {
    expect(of(plus, { paymentsKnown: false }).say).toBe('Plus renews on 3 January.');
  });

  it('draws no period from a payment that did not pay for it', () => {
    const november = pay('2026-11-03T06:30:00Z');
    expect(of(plus, { payments: [pay('2026-12-03T06:30:00Z', { status: 'REFUNDED' }), november] }).period).toBeNull();
    expect(of(plus, { payments: [november] }).period).toBeNull();
    expect(of({ ...plus, billingCycle: 'YEARLY', renewalDate: '2027-11-03' }, { payments: [november] }).period).not.toBeNull();
  });

  it('has no period without a payment, or once the date has passed', () => {
    expect(of(plus).period).toBeNull();
    const late = of({ ...plus, renewalDate: '2026-12-23' }, { payments: [december] });
    expect(late).toMatchObject({ say: 'You have Plus.', period: null });
    expect(late.sub).toMatch(/^The renewal was due on 23 December\./);
  });

  it('counts the renewal day itself as still ahead', () => {
    const s = of({ ...plus, renewalDate: '2026-12-24' }, { payments: [pay('2026-11-24T06:30:00Z')] });
    expect(s.say).toBe('Plus renews on 24 December for ₹249.');
    expect(s.period?.percent).toBe(100);
  });

  it('says a cancelled plan ends, and whether that can be undone', () => {
    const s = of({ ...plus, autoRenew: false, autoRenewResumable: true }, { payments: [december] });
    expect(s).toMatchObject({ situation: 'ending', say: 'Plus ends on 3 January. You won’t be charged again.', period: { endNote: 'Plus ends' } });
    expect(s.sub).toMatch(/You can undo this on the Fynora website\./);
    expect(of({ ...plus, autoRenew: false }).sub).toMatch(/too late to undo this/);
    expect(of({ ...plus, autoRenew: false, renewalDate: null }).say).toBe('Plus is set to end. You won’t be charged again.');
  });

  it('shows a failed renewal with the first failure and the last success, and no period', () => {
    const payments = [
      pay('2026-12-24T06:30:00Z', { amount: 0, status: 'PENDING' }),
      pay('2026-12-23T06:30:00Z', { amount: 0, status: 'PENDING' }), pay('2026-11-23T06:30:00Z'),
    ];
    expect(of({ ...plus, status: 'PAST_DUE', renewalDate: '2026-12-23' }, { payments })).toMatchObject({
      situation: 'past-due', say: 'Your last payment didn’t go through.', period: null,
      sub: 'You still have Plus, and the payment will be tried again. Check that Visa ending 4242 can be charged, or use another card on the Fynora website. If it keeps failing, you move to Free.',
      facts: [{ value: '23 Dec 2026', note: 'Payment failed' }, { value: '23 Nov 2026', note: 'Last successful payment, ₹249' }],
    });
    expect(of({ ...plus, status: 'PAST_DUE', paymentMethod: { ...card, cardLast4: null } }).sub).toMatch(/bank account or UPI app/);
  });

  it('says nothing about renewing while paused', () => {
    const s = of({ ...plus, status: 'PAUSED' }, { payments: [december] });
    expect(s).toMatchObject({ situation: 'paused', say: 'Plus is paused. Nothing is being charged.', period: null });
    expect(s.sub).not.toMatch(/renew/i);
  });

  it('keeps a Premium holder’s real price while calling the plan Plus', () => {
    const s: MySubscription = { ...plus, planCode: 'PREMIUM', planName: 'Premium' };
    expect(of(s).say).toBe('Plus renews on 3 January for ₹799.');
    const changing = { ...s, pendingChange: { toPlanCode: 'PLUS', toPlanName: 'Plus', effectiveAt: '2027-01-03T06:30:00Z' } };
    expect(of(changing, { payments: [pay('2026-12-03T06:30:00Z', { amount: 799 })] })).toMatchObject({ say: 'Plus renews on 3 January for ₹249.' });
    expect(of(changing).sub).toMatch(/^The new price starts on 3 January\./);
    mockPremium.visible = true;
    expect(of(changing).sub).toMatch(/^It changes to Plus on 3 January\./);
    mockPremium.visible = false;
  });
});

it('a plan given by Fynora’s team is never described as billed', () => {
  expect(of({ ...plus, billingCycle: null, hasBillingSubscription: false, paymentProvider: 'ADMIN_GRANT', renewalDate: null }))
    .toMatchObject({ situation: 'comp', say: 'You have Plus, free of charge.', sub: 'There is nothing to pay or cancel.' });
});

describe('bought in a phone app', () => {
  const store: MySubscription = { ...plus, paymentProvider: 'REVENUECAT', paymentMethod: null, storePlatform: 'ANDROID' };
  it.each([
    ['ANDROID', 'Google Play'], ['IOS', 'the App Store'], [null, 'the App Store or Google Play'],
  ] as const)('names the store: %s', (storePlatform, name) => {
    expect(of({ ...store, storePlatform }).say).toBe(`Plus renews on 3 January through ${name}.`);
  });
  it('sends every fix to the store', () => {
    expect(of({ ...store, status: 'PAST_DUE' }).sub).toMatch(/Check your payment details in Google Play\./);
    expect(of({ ...store, status: 'PAUSED' }).sub).toMatch(/Manage it in Google Play\./);
    expect(of({ ...store, autoRenew: false, autoRenewResumable: true }).sub).toMatch(/Manage it in Google Play\./);
  });
});

describe('payment rows', () => {
  const failed = pay('2026-12-23T06:30:00Z', { amount: 0, status: 'PENDING' });
  it('says a failed renewal will be tried again only while it will be', () => {
    expect(paymentStatus(failed, { ...plus, status: 'PAST_DUE' }, [failed, december]).text).toBe('Failed, will be tried again');
    // Recovered: the server leaves the old attempt as PENDING.
    const recovered = [pay('2026-12-24T06:30:00Z'), failed];
    expect(paymentStatus(failed, plus, recovered).text).toBe('Failed');
    // A later renewal is being retried, but this older attempt is not.
    expect(paymentStatus(failed, { ...plus, status: 'PAST_DUE' }, recovered).text).toBe('Failed');
  });
  it('of several tries, only the newest is still to be tried again', () => {
    const first = pay('2026-12-22T06:30:00Z', { amount: 0, status: 'PENDING' });
    const s = { ...plus, status: 'PAST_DUE' };
    expect([failed, first].map((p) => paymentStatus(p, s, [failed, first, december]).text)).toEqual(['Failed, will be tried again', 'Failed']);
  });
  it('keeps paise when there are any', () => {
    expect([money(1999), money(249.5), money(10, 'USD')]).toEqual(['₹1,999', '₹249.50', 'USD 10']);
  });
});

it('reads a date-only value as that calendar day', () => {
  expect(longDay('2027-01-03', now)).toBe('3\u00a0January');
  expect(longDay('nonsense', now)).toBe('');
  expect([isAhead('2026-12-24', now), isAhead('2026-12-23', now), isAhead(null, now)]).toEqual([true, false, false]);
});

describe('parity with the web app', () => {
  const web = readFileSync(join(__dirname, '../../../frontend/src/pages/landing/plans.ts'), 'utf8');
  it('has the web page’s rows for what Plus adds', () => {
    const rows = web.slice(web.indexOf('export const PLUS_ADDS'));
    const found = [...rows.slice(0, rows.indexOf('];')).matchAll(/label: '([^']+)', free: '([^']+)', plus: '([^']+)'/g)];
    expect(found.map(([, label, forFree, forPlus]) => ({ label, free: forFree, plus: forPlus }))).toEqual(PLUS_ADDS);
  });
  it('has the web page’s prices', () => {
    const found = [...web.matchAll(/price: '₹(249|799|[\d,]+)',[\s\S]*?(?=id: '|\];)/g)]
      .map(([block, monthly]) => [monthly, /secondaryPriceNote: 'or ₹([\d,]+)\/year'/.exec(block)?.[1]]).filter(([, yearly]) => yearly);
    expect(found).toEqual(Object.values(LIST_PRICES).map((p) => [p.MONTHLY, p.YEARLY].map((n) => n.toLocaleString('en-IN'))));
  });
});
