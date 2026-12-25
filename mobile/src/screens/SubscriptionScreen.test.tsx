import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SubscriptionScreen } from './SubscriptionScreen';
import { accountsApi, billingApi } from '../api/endpoints';
import { AppAlert } from '../lib/appAlert';
import { playIntroOffer, purchasePlan, restorePurchases } from '../lib/revenueCat';
import { expectHaptics } from '../test/haptics';

const mockPremium = { visible: false };
jest.mock('../lib/premiumVisibility', () => ({ get PREMIUM_PLAN_VISIBLE() { return mockPremium.visible; } }));
const mockIosPurchases = { enabled: false };
jest.mock('../lib/iosPurchases', () => ({ get IOS_PURCHASES_ENABLED() { return mockIosPurchases.enabled; } }));
jest.mock('../lib/useLargeFontScale', () => ({ useLargeFontScale: () => false }));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../api/endpoints', () => ({
  accountsApi: { list: jest.fn() },
  billingApi: { mySubscription: jest.fn(), history: jest.fn(), downloadInvoice: jest.fn(), offers: jest.fn(), pause: jest.fn(), resume: jest.fn() },
}));
jest.mock('../lib/revenueCat', () => ({
  purchasePlan: jest.fn(), playIntroOffer: jest.fn(), restorePurchases: jest.fn(),
  purchaseFailure: (e: { kind?: string }) => e.kind ?? 'other',
}));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Asha Rao' }) }));

const billing = billingApi as jest.Mocked<typeof billingApi>;
const buyPlan = purchasePlan as jest.MockedFunction<typeof purchasePlan>;
const playOffer = playIntroOffer as jest.MockedFunction<typeof playIntroOffer>;
const restoreAll = restorePurchases as jest.MockedFunction<typeof restorePurchases>;

const free = {
  planCode: 'FREE', planName: 'Free', billingCycle: null, status: 'ACTIVE', renewalDate: null, autoRenew: true,
  hasBillingSubscription: false, paymentProvider: null, storePlatform: null,
};
const web = {
  ...free, planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY', renewalDate: '2099-11-01',
  hasBillingSubscription: true, paymentProvider: 'RAZORPAY', paymentMethod: { cardLast4: '4242', cardNetwork: 'Visa' },
};
const play = { ...web, paymentProvider: 'REVENUECAT', paymentMethod: null, storePlatform: 'ANDROID' };
const paidOnce = { id: 'abcdef12-0000-0000-0000-000000000000', amount: 399, currency: 'INR', provider: 'RAZORPAY', status: 'SUCCESS', createdAt: '2026-08-01T10:00:00Z' };

function show(subscription?: object) {
  if (subscription) billing.mySubscription.mockResolvedValue(subscription as any);
  // gcTime: 0 -- without it, a successful query schedules a real 5-minute timer nothing cancels.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={queryClient}><SubscriptionScreen /></QueryClientProvider>);
  return queryClient;
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).toBeNull();

const realOS = Platform.OS;
beforeEach(() => {
  jest.restoreAllMocks();
  Platform.OS = 'android';
  mockPremium.visible = false;
  mockIosPurchases.enabled = false;
  for (const mock of [billing.mySubscription, billing.pause, billing.resume, buyPlan, restoreAll]) mock.mockReset();
  billing.history.mockReset().mockResolvedValue([]);
  billing.offers.mockReset().mockResolvedValue([]);
  playOffer.mockReset().mockResolvedValue(null);
  (accountsApi.list as jest.Mock).mockReset().mockResolvedValue([{ accountType: 'SAVINGS' }, { accountType: 'INVESTMENT' }]);
  mockNavigate.mockClear();
});
afterEach(() => { Platform.OS = realOS; });

describe('before there is a plan to show', () => {
  it('shows that it is loading', () => {
    billing.mySubscription.mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.getByTestId('billing-loading')).toBeTruthy();
  });

  it('says the plan could not be loaded, and tries again', async () => {
    billing.mySubscription.mockRejectedValueOnce(new Error('down')).mockResolvedValue(free as any);
    show();
    expect(await screen.findByText('We couldn’t load your plan. Nothing about it has changed.')).toBeTruthy();
    fireEvent.press(button('Try again'));
    expect(await screen.findByTestId('billing-free')).toBeTruthy();
  });

  it('still shows the plan when the payments cannot be loaded', async () => {
    billing.history.mockRejectedValue(new Error('down'));
    show(web);
    expect(await screen.findByText('We couldn’t load your payments.')).toBeTruthy();
    // The list asks once more as it appears, which must not send the page back to loading, for ever.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    expect(screen.getByTestId('billing-active')).toBeTruthy();
    expect(screen.getByText('We couldn’t load your payments.')).toBeTruthy();
    expect(billing.history.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('explains a plan that has ended and is not on Free yet', async () => {
    billing.mySubscription.mockRejectedValue({ response: { status: 404 } });
    show();
    expect(await screen.findByText(/Your paid plan has ended and your account is moving to Free/)).toBeTruthy();
  });
});

describe('on Free, on Android', () => {
  it('counts accounts without investments, says what Plus adds and names one price', async () => {
    show(free);
    expect(await screen.findByText('You’re on Free. You’ve added 1 of 2 accounts.')).toBeTruthy();
    expect(screen.getByLabelText('Accounts. Free: 2. Plus: No limit.')).toBeTruthy();
    expect(screen.getByTestId('plan-price-plus')).toHaveTextContent('₹249 a month');
    expect(button('Get Plus for ₹249')).toBeTruthy();
    expect(screen.queryByText(/Premium/)).toBeNull();
    expect(screen.queryByText('Payment history')).toBeNull();
  });

  it('shows Google Play’s first-month price, named after the live campaign', async () => {
    playOffer.mockResolvedValue({ offerPrice: '₹125', regularPrice: '₹249' });
    billing.offers.mockResolvedValue([{
      planCode: 'PLUS', billingCycle: 'MONTHLY', code: 'DIWALI2026', label: 'Diwali offer',
      firstPeriodPrice: 125, regularPrice: 249, endsAt: '2099-11-07T18:30:00Z',
    }]);
    show(free);
    expect(await screen.findByTestId('plan-offer-plus')).toHaveTextContent('Diwali offer · ends 7 Nov');
    expect(screen.getByTestId('plan-price-plus')).toHaveTextContent('₹125 for your first month');
    expect(screen.getByText(/Then ₹249 a month, until you cancel/)).toBeTruthy();
    expect(button('Get Plus for ₹125')).toBeTruthy();
  });

  it('keeps the regular price when Play has no offer for this customer, even with a campaign live', async () => {
    billing.offers.mockResolvedValue([{
      planCode: 'PLUS', billingCycle: 'MONTHLY', code: 'DIWALI2026', label: 'Diwali offer',
      firstPeriodPrice: 125, regularPrice: 249, endsAt: '2099-11-07T18:30:00Z',
    }]);
    show(free);
    expect(await screen.findByTestId('plan-price-plus')).toHaveTextContent('₹249 a month');
    await waitFor(() => expect(playOffer).toHaveBeenCalled());
    expect(screen.queryByTestId('plan-offer-plus')).toBeNull();
  });

  it('offers Premium too once it is visible', async () => {
    mockPremium.visible = true;
    buyPlan.mockRejectedValue({ kind: 'cancelled' });
    show(free);
    fireEvent.press(await screen.findByRole('button', { name: 'Get Premium for ₹799' }));
    await waitFor(() => expect(buyPlan).toHaveBeenCalledWith('PREMIUM', 'MONTHLY'));
  });

  it('keeps a lapsed payer’s payments and invoices', async () => {
    billing.history.mockResolvedValue([paidOnce]);
    show(free);
    expect(await screen.findByText('Payment history')).toBeTruthy();
    expect(screen.getByText('₹399')).toBeTruthy();
    expect(button('Invoice, 1 Aug 2026')).toBeTruthy();
  });

  it('offers nothing to buy during a gift', async () => {
    show({ ...free, freeGrant: { planCode: 'PLUS', planName: 'Plus', endsAt: '2099-03-05T04:30:00Z', source: 'ADMIN_GIFT' } });
    expect(await screen.findByText(/You have Plus free until 5.March.2099\./)).toBeTruthy();
    expect(screen.getByText(/nothing to pay or cancel/)).toBeTruthy();
    noButton(/^Get (Plus|Premium)/);
  });

  it('warns about an unfinished website payment beside the offer', async () => {
    show({ ...free, pendingOrder: { planCode: 'PLUS', planName: 'Plus', billingCycle: 'MONTHLY' } });
    expect(await screen.findByText(/Already paid\? Don’t pay again/)).toBeTruthy();
    expect(button('Get Plus for ₹249')).toBeTruthy();
  });

  it('never offers a second plan while a store still holds one', async () => {
    show({ ...free, hasBillingSubscription: true, paymentProvider: 'REVENUECAT', storePlatform: 'ANDROID' });
    expect(await screen.findByTestId('billing-free')).toBeTruthy();
    noButton(/^Get (Plus|Premium)/);
    expect(button('Manage subscription')).toBeTruthy();
    expect(button('Restore purchases')).toBeTruthy();
  });
});

describe('on Free, on an iPhone', () => {
  beforeEach(() => { Platform.OS = 'ios'; });

  it('says Plus can’t be bought, with no button, no price and nowhere else to buy it', async () => {
    show(free);
    expect(await screen.findByText(/You can’t buy Plus in this app right now/)).toBeTruthy();
    noButton(/^Get (Plus|Premium)/);
    expect(screen.queryByText(/₹/)).toBeNull();
    expect(screen.queryByText(/web/i)).toBeNull();
    expect(screen.queryByText('What Plus adds')).toBeNull();
  });

  it('sells Plus once the switch is on', async () => {
    mockIosPurchases.enabled = true;
    show(free);
    expect(await screen.findByRole('button', { name: 'Get Plus for ₹249' })).toBeTruthy();
    expect(screen.getByText(/You pay through the App Store/)).toBeTruthy();
  });
});

describe('buying Plus', () => {
  // Only the check's own clock is moved: Date for its 30 s limit, its 2 to 8 s waits cut to nothing.
  const realSetTimeout = global.setTimeout;
  beforeEach(() => {
    let now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => (
      ms && ms >= 2000 && ms <= 8000 ? realSetTimeout(() => { now += ms; fn(); }, 0) : realSetTimeout(fn, ms)
    )) as typeof setTimeout);
  });
  const press = async () => fireEvent.press(await screen.findByRole('button', { name: 'Get Plus for ₹249' }));

  it('waits for the server, through a dropped check, then opens Plus', async () => {
    buyPlan.mockResolvedValue(undefined);
    show(free);
    await screen.findByRole('button', { name: 'Get Plus for ₹249' });
    let answer: (s: unknown) => void = () => {};
    billing.mySubscription.mockRejectedValueOnce(new Error('Network Error'))
      .mockReturnValueOnce(new Promise((resolve) => { answer = resolve as typeof answer; })).mockResolvedValue(web as any);
    await press();
    expect(await screen.findByText('Confirming your payment')).toBeTruthy();
    expect(buyPlan).toHaveBeenCalledWith('PLUS', 'MONTHLY');
    await act(async () => { answer(web); });

    expect(await screen.findByText('It’s yours, Asha.')).toBeTruthy();
    expect(screen.getByText('Renews on 1 Nov 2099.')).toBeTruthy();
    fireEvent.press(button('See your plan'));
    expect(screen.queryByTestId('plus-opening')).toBeNull();
    expect(screen.getByTestId('billing-active')).toBeTruthy();
    expect(screen.queryByText(/Network Error/)).toBeNull();
  });

  it.each([
    ['still off', () => billing.mySubscription.mockResolvedValue(free as any)],
    ['never answers', () => billing.mySubscription.mockReturnValue(new Promise(() => {}))],
  ])('tells them not to pay again, and takes the button away, when it takes too long: %s', async (_name, arrange) => {
    buyPlan.mockResolvedValue(undefined);
    show(free);
    await screen.findByRole('button', { name: 'Get Plus for ₹249' });
    arrange();
    await press();
    expect(await screen.findByTestId('billing-slow')).toBeTruthy();
    expect(screen.getByText(/You don’t need to pay again/)).toBeTruthy();
    expect(screen.queryByTestId('plus-opening')).toBeNull();
    noButton(/^Get (Plus|Premium)/);
  });

  it('says nothing when they close the store’s sheet', async () => {
    buyPlan.mockRejectedValue({ kind: 'cancelled', message: 'Purchase was cancelled.' });
    show(free);
    await press();
    await waitFor(() => expect(button('Get Plus for ₹249')).not.toBeDisabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('plus-opening')).toBeNull();
  });

  it('takes the button away while the store waits for the money', async () => {
    buyPlan.mockRejectedValue({ kind: 'pending' });
    show(free);
    await press();
    expect(await screen.findByText('Your payment isn’t confirmed yet.')).toBeTruthy();
    noButton(/^Get (Plus|Premium)/);
  });

  it('shows the plan by itself once a waiting payment is confirmed', async () => {
    const every = jest.spyOn(global, 'setInterval');
    buyPlan.mockRejectedValue({ kind: 'pending' });
    show(free);
    await press();
    await screen.findByText('Your payment isn’t confirmed yet.');
    const recheck = every.mock.calls.find(([, ms]) => ms === 30_000)?.[0] as () => void;
    billing.mySubscription.mockResolvedValue(web as any);
    await act(async () => { recheck(); });
    expect(await screen.findByTestId('billing-active')).toBeTruthy();
  });

  it.each([
    ['owned', /already has this plan\. Tap Restore purchases/],
    ['offline', /Can’t reach Google Play/],
    ['other', /^We couldn’t complete your purchase\. Please try again\.$/],
  ])('explains a failed purchase in plain words: %s', async (kind, words) => {
    buyPlan.mockRejectedValue({ kind, message: 'No RevenueCat offering package found for plus_monthly.' });
    show(free);
    await press();
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByText(/RevenueCat/)).toBeNull();
    expect(button('Get Plus for ₹249')).not.toBeDisabled();
  });

  it('buys once however fast it is tapped', async () => {
    buyPlan.mockReturnValue(new Promise(() => {}));
    show(free);
    const buy = await screen.findByRole('button', { name: 'Get Plus for ₹249' });
    act(() => { fireEvent.press(buy); fireEvent.press(buy); });
    expect(buyPlan).toHaveBeenCalledTimes(1);
  });
});

describe('a plan from the website', () => {
  it('says when it renews, and never offers store controls', async () => {
    show(web);
    expect(await screen.findByText(/Plus renews on 1.November.2099 for ₹249\./)).toBeTruthy();
    expect(screen.getByText(/Paid with Visa ending 4242/)).toBeTruthy();
    expect(screen.getByText('Payment history')).toBeTruthy();
    noButton('Manage subscription');
    noButton('Restore purchases');
    noButton(/^Get (Plus|Premium)/);
  });

  it('opens the website’s Billing page, and reads the plan again on return', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const queryClient = show(web);
    fireEvent.press(await screen.findByRole('button', { name: 'Manage on web' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringContaining('/app/billing')));
    expect(queryClient.getQueryState(['my-subscription'])?.isInvalidated).toBe(true);
  });

  it('says so when the website cannot be opened', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no'));
    show(web);
    fireEvent.press(await screen.findByRole('button', { name: 'Manage on web' }));
    expect(await screen.findByText('We couldn’t open the Billing page. Please try again.')).toBeTruthy();
  });

  it.each([['ios', ['Manage on web', 'Pause']], ['android', ['Pause', 'Manage on web']]] as const)('orders its two rows for %s', async (os, order) => {
    Platform.OS = os;
    show(web);
    await screen.findByText('Manage your plan');
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel).filter((n) => order.includes(n));
    expect(names).toEqual(order);
  });

  const choose = (text: string) => jest.spyOn(AppAlert, 'alert')
    .mockImplementation((_title, _message, buttons) => { buttons?.find((b) => b.text === text)?.onPress?.(); });

  it('pauses after asking', async () => {
    billing.pause.mockResolvedValue({ message: 'Paused' });
    const ask = choose('Pause');
    show(web);
    fireEvent.press(await screen.findByRole('button', { name: 'Pause' }));
    expect(ask).toHaveBeenCalledWith('Pause Plus?', expect.stringMatching(/straight away, even though you’ve paid until 1.November.2099/), expect.any(Array));
    await waitFor(() => expect(billing.pause).toHaveBeenCalledTimes(1));
    await waitFor(() => expectHaptics({ success: 1 }));
  });

  it('does not pause when they change their mind', async () => {
    choose('Cancel');
    show(web);
    fireEvent.press(await screen.findByRole('button', { name: 'Pause' }));
    expect(billing.pause).not.toHaveBeenCalled();
    expectHaptics({});
  });

  it('says when a pause is refused', async () => {
    billing.pause.mockRejectedValue(new Error('down'));
    choose('Pause');
    show(web);
    fireEvent.press(await screen.findByRole('button', { name: 'Pause' }));
    expect(await screen.findByText('We couldn’t pause your subscription. Please try again.')).toBeTruthy();
    expectHaptics({ error: 1 });
  });

  it('resumes straight away, and offers no pause meanwhile', async () => {
    billing.resume.mockResolvedValue({ message: 'Resumed' });
    show({ ...web, status: 'PAUSED' });
    expect(await screen.findByText('Plus is paused. Nothing is being charged.')).toBeTruthy();
    noButton('Pause');
    expect(screen.queryByText(/renews/i)).toBeNull();
    billing.mySubscription.mockResolvedValue(web as any);
    fireEvent.press(button('Resume Plus'));
    expect(await screen.findByTestId('billing-active')).toBeTruthy();
    expect(billing.resume).toHaveBeenCalledTimes(1);
  });

  it('says when a resume is refused', async () => {
    billing.resume.mockRejectedValue(new Error('down'));
    show({ ...web, status: 'PAUSED' });
    fireEvent.press(await screen.findByRole('button', { name: 'Resume Plus' }));
    expect(await screen.findByText('We couldn’t resume your subscription. Please try again.')).toBeTruthy();
  });

  it('leads a failed renewal to the website, once', async () => {
    show({ ...web, status: 'PAST_DUE' });
    expect(await screen.findByText('Your last payment didn’t go through.')).toBeTruthy();
    expect(screen.getByText(/You still have Plus, and the payment will be tried again/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Manage on web' })).toHaveLength(1);
    noButton('Pause');
  });

  it('leads a cancellation to the website only while it can be undone', async () => {
    const queryClient = show({ ...web, autoRenew: false, autoRenewResumable: true });
    expect(await screen.findByText(/Plus ends on 1.November.2099\. You won’t be charged again\./)).toBeTruthy();
    expect(button('Manage on web')).toBeTruthy();
    act(() => { queryClient.setQueryData(['my-subscription'], { ...web, autoRenew: false, autoRenewResumable: false }); });
    expect(await screen.findByText(/too late to undo this/)).toBeTruthy();
    noButton('Manage on web');
  });

  it('calls a Premium holder’s plan Plus while Premium is hidden, at its real price', async () => {
    show({ ...web, planCode: 'PREMIUM', planName: 'Premium' });
    expect(await screen.findByText(/Plus renews on 1.November.2099 for ₹799\./)).toBeTruthy();
    expect(screen.queryByText(/Premium/)).toBeNull();
  });
});

describe('a plan from a phone store', () => {
  it('opens the store’s own subscription page', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    show(play);
    expect(await screen.findByText(/Plus renews on 1.November.2099 through Google Play\./)).toBeTruthy();
    fireEvent.press(button('Manage subscription'));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://play.google.com/store/account/subscriptions'));
    noButton('Manage on web');
  });

  it('offers no button for the other phone’s store', async () => {
    Platform.OS = 'ios';
    show(play);
    expect(await screen.findByText(/through Google Play\./)).toBeTruthy();
    noButton('Manage subscription');
    noButton('Restore purchases');
  });

  it('restores purchases, and says what happens next', async () => {
    restoreAll.mockResolvedValue(undefined);
    show(play);
    fireEvent.press(await screen.findByRole('button', { name: 'Restore purchases' }));
    expect(await screen.findByText(/If your Google Play account has a plan, it shows here in a few minutes/)).toBeTruthy();
  });

  it('says when restoring fails', async () => {
    restoreAll.mockRejectedValue(new Error('RevenueCat is not configured.'));
    show(play);
    fireEvent.press(await screen.findByRole('button', { name: 'Restore purchases' }));
    expect(await screen.findByText('We couldn’t check your purchases. Please try again.')).toBeTruthy();
  });
});

it('leads to help and invitations inside the app', async () => {
  show(web);
  fireEvent.press(await screen.findByRole('button', { name: 'Get help' }));
  fireEvent.press(button('Invite friends'));
  expect(mockNavigate.mock.calls).toEqual([['SupportTickets'], ['Referrals']]);
});
