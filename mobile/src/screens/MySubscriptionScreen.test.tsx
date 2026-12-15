import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';
import { AppAlert } from '../lib/appAlert';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MySubscriptionScreen } from './MySubscriptionScreen';
import { billingApi } from '../api/endpoints';
import { restorePurchases } from '../lib/revenueCat';
import { expectHaptics } from '../test/haptics';

jest.mock('../api/endpoints', () => ({
  billingApi: { mySubscription: jest.fn(), pause: jest.fn(), resume: jest.fn(), history: jest.fn(), downloadInvoice: jest.fn() },
  // UsageSection's tile queries -- resolved empty so they never interfere with what these tests assert.
  accountsApi: { list: jest.fn().mockResolvedValue([]) },
  goalsApi: { list: jest.fn().mockResolvedValue([]) },
  budgetsApi: { list: jest.fn().mockResolvedValue([]) },
  analyticsApi: { importStatistics: jest.fn().mockResolvedValue({ totalStatements: 0, totalTransactionsImported: 0 }) },
  usageApi: { viewCount: jest.fn().mockResolvedValue({ viewCount: 0 }) },
}));
jest.mock('../lib/revenueCat', () => ({ restorePurchases: jest.fn() }));
// Premium is hidden in the app (lib/premiumVisibility.ts). These tests default it to visible so the
// Premium paths that still exist stay tested; individual tests turn it off.
const mockPremium = { visible: true };
jest.mock('../lib/premiumVisibility', () => ({
  get PREMIUM_PLAN_VISIBLE() {
    return mockPremium.visible;
  },
}));

const mockedBillingApi = billingApi as jest.Mocked<typeof billingApi>;
const mockedRestorePurchases = restorePurchases as jest.MockedFunction<typeof restorePurchases>;

function renderScreen() {
  // gcTime: 0 -- see SubscriptionScreen.test.tsx's own comment on this exact line: without it, a
  // successful query here schedules a real 5-minute GC timer nothing ever cancels.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={queryClient}><MySubscriptionScreen /></QueryClientProvider>);
}

describe('MySubscriptionScreen', () => {
  beforeEach(() => {
    mockedBillingApi.history.mockResolvedValue([]);
  });

  it('shows a managed-on-web note and no controls for a Razorpay-owned subscription that is neither pausable nor resumable', async () => {
    // ACTIVE with auto-renewal off: not pausable (canPause needs autoRenew) and not PAUSED (so
    // not resumable either) -- the residual case that has nothing actionable here. PAST_DUE is the
    // other one; its own note carries the website pointer (next test).
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: false, renewalDate: '2026-11-01',
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    renderScreen();

    expect(await screen.findByText(/to change or cancel this subscription/i)).toBeTruthy();
    expect(screen.queryByText('Manage subscription')).toBeNull();
    expect(screen.queryByText('Restore purchases')).toBeNull();
    expect(screen.queryByText('Pause subscription')).toBeNull();
    expect(screen.queryByText('Resume subscription')).toBeNull();
  });

  it('tells a past-due customer their last payment failed, that they keep their features, and where to fix it', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'PAST_DUE', autoRenew: true, renewalDate: '2026-11-01',
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    renderScreen();

    expect(await screen.findByTestId('past-due-note')).toBeTruthy();
    expect(screen.getByText(/your last payment didn't go through/i)).toBeTruthy();
    expect(screen.getByText(/check your payment method, or change or cancel this subscription, on the billing page on the fynora website/i)).toBeTruthy();
    // One pointer to the website, not the past-due note plus the generic managed-on-web line.
    expect(screen.getAllByText(/billing page on the fynora website/i)).toHaveLength(1);
    expect(screen.queryByText(/renews/i)).toBeNull();
    expect(screen.queryByText('Pause subscription')).toBeNull();
    expect(screen.queryByText('Resume subscription')).toBeNull();
  });

  it('points a past-due store subscription to the App Store or Google Play', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'PAST_DUE', autoRenew: true, renewalDate: '2026-11-01',
      hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
    } as any);
    renderScreen();

    expect(await screen.findByText(/check your payment details in the app store or google play/i)).toBeTruthy();
  });

  it('shows a Pause button for an active Razorpay-owned subscription and pauses on confirm', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    mockedBillingApi.pause.mockResolvedValue({ message: 'Paused' });
    const alertSpy = jest.spyOn(AppAlert, 'alert').mockImplementation((_title, _msg, buttons) => {
      buttons?.find((b) => b.text === 'Pause')?.onPress?.();
    });
    renderScreen();

    fireEvent.press(await screen.findByText('Pause subscription'));

    expect(alertSpy).toHaveBeenCalledWith(
      'Pause subscription?', expect.stringMatching(/stops right away/i), expect.any(Array)
    );
    await waitFor(() => expect(mockedBillingApi.pause).toHaveBeenCalled());
    await waitFor(() => expectHaptics({ success: 1 }));
  });

  it('a pause the server refuses gives one error', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    mockedBillingApi.pause.mockRejectedValueOnce(new Error('down'));
    jest.spyOn(AppAlert, 'alert').mockImplementation((_title, _msg, buttons) => {
      buttons?.find((b) => b.text === 'Pause')?.onPress?.();
    });
    renderScreen();

    fireEvent.press(await screen.findByText('Pause subscription'));

    expect(await screen.findByText("We couldn't pause your subscription. Please try again.")).toBeTruthy();
    expectHaptics({ error: 1 });
  });

  it('does not pause when the confirmation is dismissed', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    jest.spyOn(AppAlert, 'alert').mockImplementation((_title, _msg, buttons) => {
      buttons?.find((b) => b.text === 'Cancel')?.onPress?.();
    });
    renderScreen();

    fireEvent.press(await screen.findByText('Pause subscription'));

    expect(mockedBillingApi.pause).not.toHaveBeenCalled();
    expectHaptics({});
  });

  it('shows a paused message and a Resume button instead of Pause for a paused subscription', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'PAUSED', autoRenew: true, renewalDate: '2026-11-01',
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    renderScreen();

    expect(await screen.findByText(/paused: billing and paid features are on hold/i)).toBeTruthy();
    expect(screen.getByText('Resume subscription')).toBeTruthy();
    expect(screen.queryByText('Pause subscription')).toBeNull();
    // The stale pre-pause renewal date must not render as if it were still accurate.
    expect(screen.queryByText(/renews/i)).toBeNull();
  });

  it('resumes directly with no confirmation and refetches on success', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'PAUSED', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    mockedBillingApi.resume.mockResolvedValue({ message: 'Resumed' });
    const alertSpy = jest.spyOn(AppAlert, 'alert');
    renderScreen();

    fireEvent.press(await screen.findByText('Resume subscription'));

    await waitFor(() => expect(mockedBillingApi.resume).toHaveBeenCalled());
    expect(alertSpy).not.toHaveBeenCalled();
    await waitFor(() => expectHaptics({ success: 1 }));
  });

  it('a resume the server refuses gives one error', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'PAUSED', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    mockedBillingApi.resume.mockRejectedValueOnce(new Error('down'));
    renderScreen();

    fireEvent.press(await screen.findByText('Resume subscription'));

    expect(await screen.findByText("We couldn't resume your subscription. Please try again.")).toBeTruthy();
    expectHaptics({ error: 1 });
  });

  it('explains why Pause is the only control and links to Manage on web for an active Razorpay-owned subscription', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    renderScreen();

    expect(await screen.findByText(/subscribed on the Fynora website.*change or cancel it/i)).toBeTruthy();
    expect(screen.getByText('Manage on web')).toBeTruthy();
    expect(screen.getByText('Pause subscription')).toBeTruthy();
  });

  it('opens the web Billing page when Manage on web is tapped for a Razorpay-owned subscription', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    const openURLSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    renderScreen();

    fireEvent.press(await screen.findByText('Manage on web'));

    await waitFor(() => expect(openURLSpy).toHaveBeenCalledWith(expect.stringContaining('/app/billing')));
  });

  it('leads with Manage on web ahead of Pause on iOS, as the conservative App Review posture for a non-IAP plan', async () => {
    const originalOS = Platform.OS;
    Platform.OS = 'ios';
    try {
      mockedBillingApi.mySubscription.mockResolvedValue({
        planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
        hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
      } as any);
      renderScreen();

      await screen.findByText('Pause subscription');
      const manageOnWebIndex = screen.getAllByText(/./).findIndex((n) => n.props.children === 'Manage on web');
      const pauseIndex = screen.getAllByText(/./).findIndex((n) => n.props.children === 'Pause subscription');
      expect(manageOnWebIndex).toBeGreaterThanOrEqual(0);
      expect(manageOnWebIndex).toBeLessThan(pauseIndex);
    } finally {
      Platform.OS = originalOS;
    }
  });

  it('shows a Premium holder as Plus while Premium is hidden', async () => {
    mockPremium.visible = false;
    try {
      mockedBillingApi.mySubscription.mockResolvedValue({
        planCode: 'PREMIUM', planName: 'Premium', hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
      } as any);
      renderScreen();

      expect(await screen.findByText('Restore purchases')).toBeTruthy();
      expect(screen.getAllByText('Plus').length).toBeGreaterThan(0);
      expect(screen.queryByText('Premium')).toBeNull();
    } finally {
      mockPremium.visible = true;
    }
  });

  it('shows Manage subscription and Restore Purchases for a RevenueCat-owned subscription', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PREMIUM', planName: 'Premium', hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
    } as any);
    renderScreen();

    expect(await screen.findByText('Manage subscription')).toBeTruthy();
    expect(await screen.findByText('Restore purchases')).toBeTruthy();
  });

  it('opens the OS subscription settings when Manage subscription is tapped', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PREMIUM', planName: 'Premium', hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
    } as any);
    const openURLSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    renderScreen();

    fireEvent.press(await screen.findByText('Manage subscription'));

    await waitFor(() => expect(openURLSpy).toHaveBeenCalled());
  });

  it('calls restorePurchases and refetches when Restore Purchases is tapped', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'FREE', hasBillingSubscription: false, paymentProvider: null,
    } as any);
    mockedRestorePurchases.mockResolvedValue(undefined);
    renderScreen();

    fireEvent.press(await screen.findByText('Restore purchases'));

    await waitFor(() => expect(mockedRestorePurchases).toHaveBeenCalled());
  });

  it('names a running free Plus, not Free, for a lapsed store subscriber', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'FREE', planName: 'Free', status: 'ACTIVE', hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
      freeGrant: { planCode: 'PLUS', planName: 'Plus', endsAt: '2027-03-05T10:00:00Z', source: 'ADMIN_GIFT' },
    } as any);
    renderScreen();

    expect(await screen.findByTestId('free-grant-until')).toHaveTextContent(/Free access until 5 Mar.?2027/);
    expect(screen.getByText('Plus')).toBeTruthy();
    expect(screen.queryByText('Free')).toBeNull();
  });

  it('shows the renewal date for an auto-renewing subscription', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PREMIUM', planName: 'Premium', hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
      renewalDate: '2026-11-01', autoRenew: true,
    } as any);
    renderScreen();

    expect(await screen.findByText('Renews 1 Nov 2026')).toBeTruthy();
  });

  it("shows the subscription is ending, not renewing, once autoRenew is off", async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PREMIUM', planName: 'Premium', hasBillingSubscription: true, paymentProvider: 'REVENUECAT',
      renewalDate: '2026-11-01', autoRenew: false,
    } as any);
    renderScreen();

    expect(await screen.findByText("Ends 1 Nov 2026 — won't renew")).toBeTruthy();
  });
  it('renders the billing history section beneath the subscription controls', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({
      planCode: 'PLUS', planName: 'Plus', status: 'ACTIVE', autoRenew: true,
      hasBillingSubscription: true, paymentProvider: 'RAZORPAY',
    } as any);
    mockedBillingApi.history.mockResolvedValue([
      { id: 'abcdef12-0000-0000-0000-000000000000', amount: 399, currency: 'INR', provider: 'razorpay', status: 'SUCCESS', createdAt: '2026-09-01T10:00:00Z' },
    ]);
    renderScreen();

    expect(await screen.findByText('Billing history')).toBeTruthy();
    expect(await screen.findByText('₹399')).toBeTruthy();
    expect(await screen.findByText("How you're using Plus")).toBeTruthy();
  });
});
