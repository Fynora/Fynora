import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Billing from './Billing';
import { INTENDED_BILLING_CYCLE_KEY } from './landing/plans';
import { resetBillingOffersCache } from './landing/offers';
import { billingApi, userApi, accountsApi } from '../api/endpoints';
import { CheckoutLoadError, openRazorpayCheckout } from '../lib/razorpayCheckout';
import type { BillingHistoryEntry, MySubscription, UserSettings } from '../api/endpoints';

// Premium is hidden in the app (lib/premiumVisibility.ts). These tests default it to visible so the
// Premium paths that still exist stay tested; the "while Premium is hidden" describe turns it off.
const premiumVisibility = vi.hoisted(() => ({ visible: true }));
vi.mock('../lib/premiumVisibility', () => ({
  get PREMIUM_PLAN_VISIBLE() {
    return premiumVisibility.visible;
  },
}));

vi.mock('../api/endpoints', () => ({
  billingApi: {
    history: vi.fn(), mySubscription: vi.fn(), checkout: vi.fn(), cancel: vi.fn(),
    changePlan: vi.fn(), cancelPendingOrder: vi.fn(), pause: vi.fn(), resume: vi.fn(),
    undoCancellation: vi.fn(), invoicePdf: vi.fn(), offers: vi.fn(),
  },
  userApi: { get: vi.fn() },
  accountsApi: { list: vi.fn() },
}));
vi.mock('../lib/razorpayCheckout', () => ({
  CheckoutLoadError: class extends Error {},
  openRazorpayCheckout: vi.fn(),
}));
vi.mock('../lib/download', () => ({
  downloadBlob: vi.fn(),
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Billing />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return queryClient;
}

function subscription(overrides: Partial<MySubscription> = {}): MySubscription {
  return {
    planCode: 'FREE', planName: 'Free', billingCycle: null, status: 'ACTIVE',
    renewalDate: null, autoRenew: true, hasBillingSubscription: false, pendingChange: null,
    pendingOrder: null, paymentProvider: null, paymentMethod: null, autoRenewResumable: false,
    storePlatform: null, ...overrides,
  };
}

function entry(overrides: Partial<BillingHistoryEntry> = {}): BillingHistoryEntry {
  return {
    id: 'payment-1', amount: 499, currency: 'INR', provider: 'RAZORPAY', status: 'SUCCESS',
    createdAt: '2026-08-20T10:00:00Z', ...overrides,
  };
}

function userSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    email: 'ada@example.com', fullName: 'Ada Lovelace', lowBalanceThreshold: 0, theme: 'system',
    timezone: 'UTC', phoneNumber: '+919876543210', phoneVerified: true, // synthetic-ok
    createdAt: '2026-01-01T00:00:00Z', passwordChangedAt: null, signInMethod: 'PASSWORD',
    onboardingCompleted: true, termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: true,
    ...overrides,
  };
}

const plusSubscription = (overrides: Partial<MySubscription> = {}) => subscription({
  planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
  renewalDate: '2099-11-01',
  paymentMethod: { cardLast4: '4366', cardNetwork: 'Visa', cardType: 'credit', razorpaySubscriptionId: 'sub_existing', keyId: 'rzp_test' },
  ...overrides,
});
const pendingPremium = { planCode: 'PREMIUM', planName: 'Premium', billingCycle: 'YEARLY', razorpaySubscriptionId: 'sub_stuck', keyId: 'rzp_test' };
const account = (accountType: string) => ({ accountType }) as Awaited<ReturnType<typeof accountsApi.list>>[number];
const band = () => screen.findByTestId('billing-status');
const buttons = () => screen.queryAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);

describe('Billing', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.values(billingApi).forEach((fn) => vi.mocked(fn).mockReset());
    vi.mocked(billingApi.history).mockResolvedValue([]);
    vi.mocked(billingApi.offers).mockResolvedValue([]);
    vi.mocked(openRazorpayCheckout).mockReset();
    vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings());
    vi.mocked(accountsApi.list).mockReset().mockResolvedValue([]);
    resetBillingOffersCache();
  });

  describe('on Free', () => {
    // Billing offers (backend V297). Synthetic offer, shaped like GET /billing/offers.
    const plusMonthlyOffer = {
      planCode: 'PLUS', billingCycle: 'MONTHLY' as const, code: 'DIWALI2026', label: 'Diwali offer',
      firstPeriodPrice: 125, regularPrice: 249, endsAt: '2099-11-07T18:30:00Z',
    };

    it('counts accounts as the server does: investment holdings are left out', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(accountsApi.list).mockResolvedValue([account('SAVINGS'), account('INVESTMENT'), account('INVESTMENT')]);
      renderPage();
      expect(await band()).toHaveTextContent('You’ve added 1 of 2 accounts.');
    });

    it('still opens when the accounts cannot be loaded', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(accountsApi.list).mockRejectedValue(new Error('offline'));
      renderPage();
      expect(await band()).toHaveTextContent('Free covers 2 accounts.');
      expect(screen.getByRole('button', { name: /^Get Plus for/ })).toBeEnabled();
    });

    it('says the amount on the button, and charges the cycle it names', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      vi.mocked(openRazorpayCheckout).mockResolvedValue(null);
      const user = userEvent.setup();
      renderPage();

      await user.click(await screen.findByRole('button', { name: 'Get Plus for ₹1,999' }));
      await waitFor(() => expect(billingApi.checkout).toHaveBeenLastCalledWith('PLUS', 'YEARLY'));
      expect(screen.getByText('33% less than paying monthly. GST included.')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Monthly' }));
      expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('plan-price-plus')).toHaveTextContent('₹249 a month');
      await user.click(screen.getByRole('button', { name: 'Get Plus for ₹249' }));
      await waitFor(() => expect(billingApi.checkout).toHaveBeenLastCalledWith('PLUS', 'MONTHLY'));
    });

    it.each([['monthly', '₹249 a month'], ['yearly', '₹1,999 a year']])(
      'opens on the %s choice made on the public page, then forgets it', async (stored, price) => {
        localStorage.setItem(INTENDED_BILLING_CYCLE_KEY, stored);
        vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
        renderPage();
        expect(await screen.findByTestId('plan-price-plus')).toHaveTextContent(price);
        await waitFor(() => expect(localStorage.getItem(INTENDED_BILLING_CYCLE_KEY)).toBeNull());
      });

    it('shows a live offer with what follows it', async () => {
      localStorage.setItem(INTENDED_BILLING_CYCLE_KEY, 'monthly');
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.offers).mockResolvedValue([plusMonthlyOffer]);
      renderPage();
      expect(await screen.findByTestId('plan-offer-plus')).toHaveTextContent('Diwali offer · ends 7 Nov');
      expect(screen.getByTestId('plan-price-plus')).toHaveTextContent('₹125 ₹249 a month');
      expect(screen.getByText(/₹125 for your first month, then ₹249\/month\./)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Get Plus for ₹125' })).toBeInTheDocument();
    });

    it('sells Plus only, and never an extended history it does not give', async () => {
      premiumVisibility.visible = false;
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      renderPage();
      await band();
      expect(buttons()).toEqual(['Monthly', 'Yearly', 'Get Plus for ₹1,999']);
      expect(document.body).not.toHaveTextContent(/premium|extended (financial )?history/i);
      premiumVisibility.visible = true;
    });

    it('sells Premium too once it is visible', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Get Premium for ₹8,000' }));
      await waitFor(() => expect(billingApi.checkout).toHaveBeenCalledWith('PREMIUM', 'YEARLY'));
    });

    it('offers nothing to buy, pay or cancel during a gift of Plus', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        freeGrant: { planCode: 'PLUS', planName: 'Plus', endsAt: '2099-03-05T04:30:00Z', source: 'ADMIN_GIFT' },
      }));
      renderPage();
      expect(await band()).toHaveTextContent(/You have Plus free until 5.March.2099\./);
      expect(buttons()).toEqual([]);
    });

    it('prefills the Razorpay widget with the signed-in user\'s email, phone, and name', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      vi.mocked(userApi.get).mockResolvedValue(userSettings({
        email: 'grace@example.com', fullName: 'Grace Hopper', phoneNumber: '+911234567890', // synthetic-ok
      }));
      const user = userEvent.setup();
      renderPage();
      await screen.findByTestId('billing-status');

      await user.click(screen.getByRole('button', { name: /^Get Plus for/ }));

      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          prefill: { email: 'grace@example.com', contact: '+911234567890', name: 'Grace Hopper' }, // synthetic-ok
        })
      ));
    });

    it('omits the phone from prefill when the account has none (e.g. Google sign-in)', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      vi.mocked(userApi.get).mockResolvedValue(userSettings({ phoneNumber: null }));
      const user = userEvent.setup();
      renderPage();
      await screen.findByTestId('billing-status');

      await user.click(screen.getByRole('button', { name: /^Get Plus for/ }));

      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ prefill: expect.not.objectContaining({ contact: expect.anything() }) })
      ));
    });

    it.each([
      ['an unfinished payment', 409, 'You have an unfinished payment for another plan. Cancel it before starting a new one.', undefined],
      // Bought in the phone app since this page loaded: there is no unfinished payment to cancel.
      ['a plan bought elsewhere', 409, 'You already have a subscription. Cancel it before starting a new one.', undefined],
      ['a crash on the server, in words a person can use', 500, 'Unexpected error', 'We couldn’t start the payment. Please try again in a few minutes.'],
    ])('when the purchase is refused, says why: %s', async (_, status, message, shown) => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockRejectedValue({
        response: { status, data: { message, errorCode: status === 500 ? 'INTERNAL_ERROR' : 'CONFLICT' } },
      });
      const user = userEvent.setup();
      renderPage();
      await screen.findByTestId('billing-status');

      await user.click(screen.getByRole('button', { name: /^Get Plus for/ }));

      expect((await screen.findByRole('alert')).textContent).toBe(shown ?? message);
      // Asked again, so the page then shows whatever the server knows and this page did not.
      await waitFor(() => expect(billingApi.mySubscription).toHaveBeenCalledTimes(2));
    });

    it('says what to try when the payment window itself cannot load', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      vi.mocked(openRazorpayCheckout).mockRejectedValue(new CheckoutLoadError("We couldn't load the payment page. Please try again."));
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^Get Plus for/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent('If you use an ad blocker, turn it off for this page');
    });

    it('double-clicking Upgrade only checks out once', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      let resolveCheckout: (v: { razorpaySubscriptionId: string; keyId: string }) => void;
      vi.mocked(billingApi.checkout).mockReturnValue(new Promise((resolve) => { resolveCheckout = resolve; }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      const user = userEvent.setup();
      renderPage();
      await screen.findByTestId('billing-status');

      await user.click(screen.getByRole('button', { name: /^Get Plus for/ }));
      // billingApi.checkout hasn't resolved yet -- a second click must not fire a second checkout.
      await user.click(screen.getByRole('button', { name: /^Get Plus for/ }));
      resolveCheckout!({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });

      await waitFor(() => expect(billingApi.checkout).toHaveBeenCalledTimes(1));
    });
  });

  describe('an unfinished payment', () => {
    it('is the first thing said, with nothing else to buy', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({ pendingOrder: pendingPremium }));
      renderPage();
      expect(await band()).toHaveTextContent('Your Premium payment isn’t finished.Yearly plan, ₹8,000 including GST.');
      expect(buttons()).toEqual(['Continue payment', 'Cancel this payment']);
    });

    it('leaves the price out when an offer changes it', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({ pendingOrder: { ...pendingPremium, planCode: 'PLUS', planName: 'Plus' } }));
      vi.mocked(billingApi.offers).mockResolvedValue([{
        planCode: 'PLUS', billingCycle: 'YEARLY', code: 'X', label: 'Offer', firstPeriodPrice: 999, regularPrice: 1999, endsAt: '2099-11-07T18:30:00Z',
      }]);
      renderPage();
      await waitFor(async () => expect(await band()).toHaveTextContent('Yearly plan. Already paid?'));
    });

    it('for an upgrade keeps the plan they have in the band', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ pendingOrder: pendingPremium }));
      renderPage();
      expect(await band()).toHaveTextContent('Plus renews on');
      expect(screen.getByText('Your Premium payment isn’t finished')).toBeInTheDocument();
      expect(buttons()).toContain('Continue payment');
    });

    it('resuming a pending order opens Razorpay directly without calling checkout again, prefilled', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        pendingOrder: { planCode: 'PREMIUM', planName: 'Premium', billingCycle: 'YEARLY', razorpaySubscriptionId: 'sub_stuck', keyId: 'rzp_test' },
      }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('button', { name: /continue payment/i });

      await user.click(screen.getByRole('button', { name: /continue payment/i }));

      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'rzp_test', subscription_id: 'sub_stuck',
          prefill: { email: 'ada@example.com', contact: '+919876543210', name: 'Ada Lovelace' }, // synthetic-ok
        })
      ));
      expect(billingApi.checkout).not.toHaveBeenCalled();
    });

    it('shows an error if resuming a pending order fails to open Razorpay', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        pendingOrder: { planCode: 'PREMIUM', planName: 'Premium', billingCycle: 'YEARLY', razorpaySubscriptionId: 'sub_stuck', keyId: 'rzp_test' },
      }));
      vi.mocked(openRazorpayCheckout).mockRejectedValue(new Error('Failed to load Razorpay Checkout.'));
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('button', { name: /continue payment/i });

      await user.click(screen.getByRole('button', { name: /continue payment/i }));

      expect(await screen.findByText(/couldn.t continue this payment/i)).toBeInTheDocument();
    });

    it('disables Resume checkout while a resume is already in flight', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        pendingOrder: { planCode: 'PREMIUM', planName: 'Premium', billingCycle: 'YEARLY', razorpaySubscriptionId: 'sub_stuck', keyId: 'rzp_test' },
      }));
      let resolveCheckout: (v: { paymentId: string } | null) => void;
      vi.mocked(openRazorpayCheckout).mockReturnValue(new Promise((resolve) => { resolveCheckout = resolve; }));
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('button', { name: /continue payment/i });

      await user.click(screen.getByRole('button', { name: /continue payment/i }));
      // Still in flight (the mocked promise hasn't resolved yet) -- a second click must not open a
      // second Razorpay widget.
      await user.click(screen.getByRole('button', { name: /continue payment/i }));
      resolveCheckout!({ paymentId: 'pay_1' });

      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalledTimes(1));
    });
    it('is cancelled after a confirmation', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({ pendingOrder: pendingPremium }));
      vi.mocked(billingApi.cancelPendingOrder).mockResolvedValue({ message: 'Cancelled' });
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Cancel this payment' }));
      expect(billingApi.cancelPendingOrder).not.toHaveBeenCalled();
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel payment' }));
      await waitFor(() => expect(billingApi.cancelPendingOrder).toHaveBeenCalled());
    });
  });

  describe('the moment after paying for Plus', () => {
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
    afterEach(() => { vi.useRealTimers(); });
    const plus = () => subscription({
      planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', hasBillingSubscription: true, renewalDate: '2027-01-23T06:00:00Z',
    });

    let client: QueryClient;
    async function pay() {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.checkout).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      client = renderPage();
      await user.click(await screen.findByRole('button', { name: /^Get Plus for/ }));
      return user;
    }

    it('waits, then opens once the server says Plus is on', async () => {
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      await pay();
      expect(await screen.findByRole('dialog', { name: 'Confirming your payment' })).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(4100);
      expect(screen.getByRole('dialog', { name: 'Confirming your payment' })).toBeInTheDocument();

      vi.mocked(billingApi.mySubscription).mockResolvedValue(plus());
      vi.mocked(billingApi.history).mockResolvedValue([entry()]);
      await vi.advanceTimersByTimeAsync(2100);
      const dialog = await screen.findByRole('dialog', { name: 'Plus is on' });
      expect(dialog).toHaveTextContent('It’s yours, Ada.');
      expect(dialog).toHaveTextContent('Renews on 23 Jan 2027.');
      // The payment is in the history without a reload.
      expect(await screen.findByText('₹499')).toBeInTheDocument();
    });

    it('survives a dropped connection while waiting', async () => {
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      await pay();
      await screen.findByRole('dialog', { name: 'Confirming your payment' });
      vi.mocked(billingApi.mySubscription).mockRejectedValue(new Error('offline'));
      await vi.advanceTimersByTimeAsync(4100);
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plus());
      await vi.advanceTimersByTimeAsync(2100);
      expect(await screen.findByRole('dialog', { name: 'Plus is on' })).toBeInTheDocument();
    });

    it.each([
      ['still off', () => vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription())],
      ['never answers', () => vi.mocked(billingApi.mySubscription).mockReturnValue(new Promise(() => {}))],
      ['offline', () => vi.mocked(billingApi.mySubscription).mockRejectedValue(new Error('offline'))],
    ])('gives the page back after 30 seconds and says not to pay again: %s', async (_name, arrange) => {
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      await pay();
      await screen.findByRole('dialog', { name: 'Confirming your payment' });
      arrange();
      await vi.advanceTimersByTimeAsync(33_000);
      await waitFor(() => expect(screen.queryByTestId('plus-opening')).not.toBeInTheDocument());
      expect(screen.getByText(/You don’t need to pay again/)).toBeInTheDocument();
    });

    it('after a slow confirmation offers neither to pay again nor to cancel, and catches up by itself', async () => {
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      await pay();
      await screen.findByRole('dialog', { name: 'Confirming your payment' });
      // What the server really says until the webhook lands: the order is still pending.
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        pendingOrder: { planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' },
      }));
      await vi.advanceTimersByTimeAsync(33_000);
      expect(await screen.findByText(/You don’t need to pay again/)).toBeInTheDocument();
      expect(screen.queryByText(/isn’t finished/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Get Plus for/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /payment/ })).not.toBeInTheDocument();

      vi.mocked(billingApi.mySubscription).mockResolvedValue(plus());
      const invalidated = vi.spyOn(client, 'invalidateQueries');
      await vi.advanceTimersByTimeAsync(16_000);
      await waitFor(() => expect(screen.getByTestId('billing-status')).toHaveAttribute('data-situation', 'active'));
      expect(screen.queryByText(/You don’t need to pay again/)).not.toBeInTheDocument();
      expect(invalidated).toHaveBeenCalledWith({ queryKey: ['entitlements'] });
    });

    it('closed while waiting, it does not come back', async () => {
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      const user = await pay();
      await screen.findByRole('dialog', { name: 'Confirming your payment' });
      await user.keyboard('{Escape}');
      expect(screen.getByText(/Activating your Plus plan/)).toBeInTheDocument();
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plus());
      await vi.advanceTimersByTimeAsync(4100);
      await waitFor(() => expect(screen.getByTestId('billing-status')).toHaveAttribute('data-situation', 'active'));
      expect(screen.queryByTestId('plus-opening')).not.toBeInTheDocument();
      expect(screen.queryByText(/You don’t need to pay again/)).not.toBeInTheDocument();
    });

    it('does not play when the payment window is closed without paying', async () => {
      vi.mocked(openRazorpayCheckout).mockResolvedValue(null);
      await pay();
      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(2100);
      expect(screen.queryByTestId('plus-opening')).not.toBeInTheDocument();
    });
  });

  describe('on Plus', () => {
    beforeEach(() => { premiumVisibility.visible = false; });
    afterEach(() => { premiumVisibility.visible = true; });

    it('offers the card, pause and cancel, and never a cycle switch the server refuses', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      renderPage();
      expect(await band()).toHaveTextContent(/Plus renews on 1.November.2099 for ₹249\./);
      expect(buttons()).toEqual(['Update card', 'Pause', 'Cancel Plus']);
      expect(screen.getByText(/takes a small payment and refunds it/)).toBeInTheDocument();
      expect(screen.getByText('Want to pay yearly?')).toBeInTheDocument();
    });

    it('does not suggest yearly to someone who pays yearly', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ billingCycle: 'YEARLY' }));
      renderPage();
      expect(await band()).toHaveTextContent('for ₹1,999.');
      expect(screen.queryByText('Want to pay yearly?')).not.toBeInTheDocument();
    });

    it('has no card button without a card', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({
        paymentMethod: { cardLast4: null, cardNetwork: null, cardType: null, razorpaySubscriptionId: 'sub_existing', keyId: 'rzp_test' },
      }));
      renderPage();
      expect(await screen.findByText('Paid through Razorpay without a card. It can’t be changed here.')).toBeInTheDocument();
      expect(buttons()).toEqual(['Pause', 'Cancel Plus']);
    });

    it.each([
      ['Cancel Plus', 'Cancel Plus', 'cancel'], ['Pause', 'Pause', 'pause'],
    ] as const)('%s asks first', async (button, confirm, call) => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      vi.mocked(billingApi[call]).mockResolvedValue({ message: 'Done' });
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: button }));
      expect(billingApi[call]).not.toHaveBeenCalled();
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: confirm }));
      await waitFor(() => expect(billingApi[call]).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    });

    it('shows the server’s reason when it refuses to pause, and drops it on the next try', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      vi.mocked(billingApi.pause).mockRejectedValueOnce({ response: { data: { message: 'You can pause once your regular billing starts.' } } });
      const user = userEvent.setup();
      renderPage();
      const pause = async () => {
        await user.click(await screen.findByRole('button', { name: 'Pause' }));
        await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Pause' }));
      };
      await pause();
      expect(await screen.findByRole('alert')).toHaveTextContent('You can pause once your regular billing starts.');
      vi.mocked(billingApi.pause).mockResolvedValue({ message: 'Paused' });
      await pause();
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });

    it('once cancelled can be kept, directly', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ autoRenew: false, autoRenewResumable: true }));
      vi.mocked(billingApi.undoCancellation).mockResolvedValue({ message: 'Auto-renewal resumed' });
      const user = userEvent.setup();
      renderPage();
      expect(await band()).toHaveTextContent('You won’t be charged again.');
      expect(buttons()).toEqual(['Keep Plus']);
      await user.click(screen.getByRole('button', { name: 'Keep Plus' }));
      await waitFor(() => expect(billingApi.undoCancellation).toHaveBeenCalled());
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('offers no way back once the cancellation has gone to Razorpay', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ autoRenew: false }));
      renderPage();
      expect(await band()).toHaveTextContent('too late to undo this');
      expect(buttons()).toEqual([]);
      expect(screen.queryByText(/takes a small payment and refunds it/)).not.toBeInTheDocument();
    });

    it('paused has one button, and it resumes directly', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ status: 'PAUSED' }));
      vi.mocked(billingApi.resume).mockResolvedValue({ message: 'Resumed' });
      const user = userEvent.setup();
      renderPage();
      await band();
      expect(buttons()).toEqual(['Resume Plus']);
      await user.click(screen.getByRole('button', { name: 'Resume Plus' }));
      await waitFor(() => expect(billingApi.resume).toHaveBeenCalled());
    });

    it('with a failed renewal offers the card, Razorpay’s own way to recover, and a way out', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ status: 'PAST_DUE' }));
      renderPage();
      expect(await band()).toHaveTextContent('Your last payment didn’t go through.');
      expect(buttons()).toEqual(['Update card', 'Cancel Plus']);
    });

    it.each(['ACTIVE', 'PAUSED', 'PAST_DUE'])('bought in a phone app is read-only here: %s', async (status) => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({
        paymentProvider: 'REVENUECAT', paymentMethod: null, storePlatform: 'IOS', status,
      }));
      renderPage();
      expect(await band()).toHaveTextContent('the App Store');
      expect(buttons()).toEqual([]);
      expect(document.body).not.toHaveTextContent(/razorpay/i);
    });

    it('given by Fynora has nothing to buy, change or cancel', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({
        billingCycle: null, hasBillingSubscription: false, paymentProvider: 'ADMIN_GRANT', paymentMethod: null, renewalDate: null,
      }));
      renderPage();
      expect(await band()).toHaveTextContent('You have Plus, free of charge.');
      expect(buttons()).toEqual([]);
      expect(document.body).not.toHaveTextContent(/razorpay/i);
    });

    it('on a hidden Premium plan can move to the Plus price', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ planCode: 'PREMIUM', planName: 'Premium' }));
      vi.mocked(billingApi.changePlan).mockResolvedValue(null);
      const user = userEvent.setup();
      renderPage();
      expect(await band()).toHaveTextContent('for ₹799.');
      expect(document.body).not.toHaveTextContent(/premium/i);
      await user.click(screen.getByRole('button', { name: 'Switch to Plus' }));
      await waitFor(() => expect(billingApi.changePlan).toHaveBeenCalledWith('PLUS', 'MONTHLY'));
      expect(openRazorpayCheckout).not.toHaveBeenCalled();
    });

    it.each([
      ['a change is already scheduled', { pendingChange: { toPlanCode: 'PLUS', toPlanName: 'Plus', effectiveAt: '2099-11-01T00:00:00Z' } }],
      ['the plan is ending', { autoRenew: false, autoRenewResumable: true }],
    ])('does not offer the Plus price when %s', async (_when, overrides) => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ planCode: 'PREMIUM', planName: 'Premium', ...overrides }));
      renderPage();
      await band();
      expect(screen.queryByRole('button', { name: 'Switch to Plus' })).not.toBeInTheDocument();
    });

    it('clicking Update card opens Razorpay Checkout against the existing subscription', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', hasBillingSubscription: true,
        paymentProvider: 'RAZORPAY',
        paymentMethod: { cardLast4: '4366', cardNetwork: 'Visa', cardType: 'credit', razorpaySubscriptionId: 'sub_existing', keyId: 'rzp_test' },
      }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('button', { name: 'Update card' });

      await user.click(screen.getByRole('button', { name: 'Update card' }));

      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'rzp_test', subscription_id: 'sub_existing' })
      ));
      // Not a new checkout -- billingApi.checkout() must never be called for this flow.
      expect(billingApi.checkout).not.toHaveBeenCalled();
    });

    it('does not refetch the subscription if that window is dismissed', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({
        planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', hasBillingSubscription: true,
        paymentProvider: 'RAZORPAY',
        paymentMethod: { cardLast4: '4366', cardNetwork: 'Visa', cardType: 'credit', razorpaySubscriptionId: 'sub_existing', keyId: 'rzp_test' },
      }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue(null); // dismissed, per its own documented contract
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('button', { name: 'Update card' });

      await user.click(screen.getByRole('button', { name: 'Update card' }));

      await waitFor(() => expect(openRazorpayCheckout).toHaveBeenCalled());
      expect(billingApi.mySubscription).toHaveBeenCalledTimes(1); // no refetch triggered
    });
  });

  describe('upgrading to Premium, when it is visible', () => {
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
    afterEach(() => { vi.useRealTimers(); });
    const start = async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Choose Premium' }));
    };

    it('opens one payment window at a time', async () => {
      let resolveChange!: (v: { razorpaySubscriptionId: string; keyId: string }) => void;
      vi.mocked(billingApi.changePlan).mockReturnValue(new Promise((resolve) => { resolveChange = resolve; }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue(null);
      await start();
      expect(screen.getByRole('button', { name: 'Update card' })).toBeDisabled();
      resolveChange({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Update card' })).toBeEnabled());
      expect(openRazorpayCheckout).toHaveBeenCalledTimes(1);
    });

    it('while it is confirmed, changes nothing else; when slow, never asks to pay again', async () => {
      vi.mocked(billingApi.changePlan).mockResolvedValue({ razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' });
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      await start();
      expect(await screen.findByText('Activating your Premium plan…')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Update card' })).toBeDisabled();
      // The order stays pending on the server until the webhook lands.
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ pendingOrder: pendingPremium }));
      await vi.advanceTimersByTimeAsync(33_000);
      expect(await screen.findByText(/You don’t need to pay again/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Continue payment' })).not.toBeInTheDocument();

      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ planCode: 'PREMIUM', planName: 'Premium' }));
      await vi.advanceTimersByTimeAsync(16_000);
      await waitFor(() => expect(screen.queryByText(/You don’t need to pay again/)).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Update card' })).toBeEnabled();
    });
  });

  describe('payment history', () => {
    it('is left out for someone who has never paid here', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      renderPage();
      await band();
      expect(screen.queryByText('Payment history')).not.toBeInTheDocument();
    });

    it('says when it could not be loaded, and loads on the next try', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([entry()]);
      const user = userEvent.setup();
      renderPage();
      expect(await screen.findByText('We couldn’t load your payments.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('₹499')).toBeInTheDocument();
    });

    it('gives a failed payment no amount and no invoice', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockResolvedValue([entry({ status: 'FAILED', amount: 0 })]);
      renderPage();
      expect(await screen.findByText('Failed')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent('₹0');
      expect(screen.queryByRole('button', { name: /invoice/ })).not.toBeInTheDocument();
    });

    it('keeps the invoice of a refunded payment: it is still the record of the sale', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockResolvedValue([entry({ status: 'REFUNDED' })]);
      renderPage();
      expect(await screen.findByText('Refunded')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^View invoice/ })).toBeEnabled();
    });

    it('opens the invoice PDF in a new tab when View is clicked on a successful payment', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockResolvedValue([entry({ status: 'SUCCESS' })]);
      const blob = new Blob(['%PDF-fake'], { type: 'application/pdf' });
      vi.mocked(billingApi.invoicePdf).mockResolvedValue(blob);
      const createObjectURL = vi.fn().mockReturnValue('blob:fake-url');
      vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
      const tab = { location: { href: '' }, close: vi.fn() };
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
      renderPage();

      await screen.findByText('₹499');
      await userEvent.click(screen.getByRole('button', { name: /^View invoice/ }));

      await waitFor(() => expect(billingApi.invoicePdf).toHaveBeenCalledWith('payment-1'));
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      await waitFor(() => expect(tab.location.href).toBe('blob:fake-url'));
      // Before the PDF was fetched, while the browser still counts it as the person's own click.
      expect(openSpy.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(billingApi.invoicePdf).mock.invocationCallOrder[0]);
      vi.unstubAllGlobals();
    });

    it('downloads the invoice when the browser allows no new tab', async () => {
      const { downloadBlob } = await import('../lib/download');
      vi.mocked(downloadBlob).mockClear();
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockResolvedValue([entry()]);
      const blob = new Blob(['%PDF-fake'], { type: 'application/pdf' });
      vi.mocked(billingApi.invoicePdf).mockResolvedValue(blob);
      vi.spyOn(window, 'open').mockReturnValue(null);
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: /^View invoice/ }));
      await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(blob, 'fynora-invoice-payment-.pdf'));
    });

    it('closes the empty tab when the invoice cannot be fetched', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockResolvedValue([entry()]);
      vi.mocked(billingApi.invoicePdf).mockRejectedValue(new Error('offline'));
      const tab = { location: { href: '' }, close: vi.fn() };
      vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: /^View invoice/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent('We couldn\'t open this invoice.');
      expect(tab.close).toHaveBeenCalled();
    });

    it('downloads the invoice PDF when Download is clicked on a successful payment', async () => {
      const { downloadBlob } = await import('../lib/download');
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      vi.mocked(billingApi.history).mockResolvedValue([entry({ status: 'SUCCESS' })]);
      const blob = new Blob(['%PDF-fake'], { type: 'application/pdf' });
      vi.mocked(billingApi.invoicePdf).mockResolvedValue(blob);
      renderPage();

      await screen.findByText('₹499');
      await userEvent.click(screen.getByRole('button', { name: /^Download invoice/ }));

      await waitFor(() => expect(billingApi.invoicePdf).toHaveBeenCalledWith('payment-1'));
      expect(downloadBlob).toHaveBeenCalledWith(blob, 'fynora-invoice-payment-.pdf');
    });
  });

  describe('catches up by itself', () => {
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
    afterEach(() => { vi.useRealTimers(); });
    const plusOrder = { ...pendingPremium, planCode: 'PLUS', planName: 'Plus' };

    it('when a cancelled plan has ended and the server has not yet moved it to Free', async () => {
      vi.mocked(billingApi.mySubscription).mockRejectedValue({ response: { status: 404 } });
      renderPage();
      expect(await screen.findByText(/Your paid plan has ended/)).toBeInTheDocument();
      expect(screen.queryByText(/Nothing about it has changed/)).not.toBeInTheDocument();
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await band()).toHaveTextContent('You’re on Free.');
    });

    it('when an unfinished payment turns out to be paid', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({ pendingOrder: plusOrder }));
      renderPage();
      expect(await band()).toHaveTextContent('isn’t finished');
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      await vi.advanceTimersByTimeAsync(16_000);
      await waitFor(async () => expect(await band()).toHaveTextContent('Plus renews on'));
    });

    it('when the payment is reported after the plan', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({ pendingOrder: plusOrder }));
      renderPage();
      await band();
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      await vi.advanceTimersByTimeAsync(16_000);
      expect(await screen.findByText('Payments show here once Razorpay confirms them.')).toBeInTheDocument();
      vi.mocked(billingApi.history).mockResolvedValue([entry()]);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await screen.findByText('₹499')).toBeInTheDocument();
    });

    it('when a new card settles a failed renewal', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ status: 'PAST_DUE' }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Update card' }));
      expect(await screen.findByText(/once the payment is confirmed/)).toBeInTheDocument();
      expect(openRazorpayCheckout).toHaveBeenLastCalledWith(expect.objectContaining({
        subscription_id: 'sub_existing', subscription_card_change: true,
      }));
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
      await vi.advanceTimersByTimeAsync(16_000);
      expect(await screen.findByText('Your payment went through.')).toBeInTheDocument();
    });

    it('and never says a payment went through when the plan fell to Free instead', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ status: 'PAST_DUE' }));
      vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Update card' }));
      await screen.findByText(/once the payment is confirmed/);
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
      await vi.advanceTimersByTimeAsync(16_000);
      await waitFor(async () => expect(await band()).toHaveTextContent('You’re on Free.'));
      expect(screen.queryByText('Your payment went through.')).not.toBeInTheDocument();
    });
  });

  it('after the payment window is closed unpaid, shows the unfinished payment the server now holds', async () => {
    vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
    vi.mocked(billingApi.checkout).mockImplementation(async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription({ pendingOrder: { ...pendingPremium, planCode: 'PLUS', planName: 'Plus' } }));
      return { razorpaySubscriptionId: 'sub_new', keyId: 'rzp_test' };
    });
    vi.mocked(openRazorpayCheckout).mockResolvedValue(null);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Get Plus for/ }));
    await waitFor(async () => expect(await band()).toHaveTextContent('Your Plus payment isn’t finished.'));
  });

  it('takes the note about a new card down once the plan is ending: there is no next payment', async () => {
    vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription());
    vi.mocked(openRazorpayCheckout).mockResolvedValue({ paymentId: 'pay_1' });
    vi.mocked(billingApi.cancel).mockImplementation(async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ autoRenew: false, autoRenewResumable: true }));
      return { message: 'Cancelled' };
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Update card' }));
    expect(await screen.findByText(/after your next payment/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel Plus' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel Plus' }));
    await waitFor(async () => expect(await band()).toHaveTextContent('You won’t be charged again.'));
    expect(screen.queryByText(/after your next payment/)).not.toBeInTheDocument();
  });

  describe('cancelling after a renewal payment failed', () => {
    const cancelInDialog = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel Plus' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog).toHaveTextContent('you move to Free straight away and the payment won’t be tried again');
      // Nothing is left of a paid period, so nothing may promise one.
      expect(dialog).not.toHaveTextContent(/You keep Plus until/);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel Plus' }));
    };

    it('moves to Free, and reads the features and payments again', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ status: 'PAST_DUE' }));
      vi.mocked(billingApi.cancel).mockImplementation(async () => {
        vi.mocked(billingApi.mySubscription).mockResolvedValue(subscription());
        return { message: 'Cancelled' };
      });
      renderPage();
      await cancelInDialog();
      await waitFor(async () => expect(await band()).toHaveTextContent('You’re on Free.'));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(billingApi.history).toHaveBeenCalledTimes(2);
    });

    it('says why when it could not be cancelled, and can be tried again', async () => {
      const message = 'We couldn\'t confirm the cancellation with Razorpay. Please try again in a minute.';
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ status: 'PAST_DUE' }));
      vi.mocked(billingApi.cancel).mockRejectedValue({ response: { status: 503, data: { message } } });
      renderPage();
      await cancelInDialog();
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(await screen.findByRole('button', { name: 'Cancel Plus' })).toBeEnabled();
    });

    it('is offered to someone who does not pay by card, who has nothing else to press', async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({
        status: 'PAST_DUE', paymentMethod: { cardLast4: null, cardNetwork: null, cardType: null, razorpaySubscriptionId: 'sub_existing', keyId: 'rzp_test' },
      }));
      renderPage();
      expect(await screen.findByRole('button', { name: 'Cancel Plus' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Update card' })).not.toBeInTheDocument();
    });
  });

  describe('cancelling close to the renewal', () => {
    const inDays = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
    };
    it.each([
      [2, false, 'You won’t be charged again.'],
      [1, true, 'You won’t be charged again.'],
      [0, true, 'Today’s payment may have started already. If it has, it can still go through.'],
    ])('%i days before: says it cannot be undone: %s', async (days, final, text) => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ renewalDate: inDays(days) }));
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel Plus' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog).toHaveTextContent(text);
      expect(dialog.textContent!.includes('This can’t be undone')).toBe(final);
      if (days === 0) expect(dialog).not.toHaveTextContent('You won’t be charged again.');
    });
  });

  it('after a refusal, shows what the server knows', async () => {
    vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ autoRenew: false, autoRenewResumable: true }));
    vi.mocked(billingApi.undoCancellation).mockImplementation(async () => {
      vi.mocked(billingApi.mySubscription).mockResolvedValue(plusSubscription({ autoRenew: false }));
      throw Object.assign(new Error('409'), { response: { status: 409, data: { message: 'Your subscription is set to end and can no longer be resumed.' } } });
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Keep/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('can no longer be resumed');
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Keep/ })).not.toBeInTheDocument());
  });

  it('says so when the plan cannot be loaded, and loads on the next try', async () => {
    vi.mocked(billingApi.mySubscription).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(subscription());
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/We couldn’t load your plan/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await band()).toHaveTextContent('You’re on Free.');
  });
});
