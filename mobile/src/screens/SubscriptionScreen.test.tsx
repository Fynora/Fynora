import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SubscriptionScreen } from './SubscriptionScreen';
import { billingApi } from '../api/endpoints';

jest.mock('../api/endpoints', () => ({ billingApi: { mySubscription: jest.fn() } }));
const mockPaywall: { props: { onPlusPaid?: () => void; onPlusNotConfirmed?: () => void } } = { props: {} };
jest.mock('./PaywallScreen', () => ({
  PaywallScreen: (props: object) => { mockPaywall.props = props; const { Text } = require('react-native'); return <Text>PAYWALL</Text>; },
}));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Asha Rao' }) }));
jest.mock('./MySubscriptionScreen', () => ({ MySubscriptionScreen: () => { const { Text } = require('react-native'); return <Text>MY_SUBSCRIPTION</Text>; } }));

const mockedBillingApi = billingApi as jest.Mocked<typeof billingApi>;

function renderScreen() {
  // gcTime: 0 -- without it, a successful query here schedules a real 5-minute garbage-collection
  // setTimeout (React Query v5's default gcTime) that this QueryClient instance is never
  // explicitly unmounted to cancel, and Jest waits on it before the process can exit. See the 26
  // other test files across this app that already set this for the same reason.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return { queryClient, ...render(<QueryClientProvider client={queryClient}><SubscriptionScreen /></QueryClientProvider>) };
}

describe('SubscriptionScreen', () => {
  it('shows the Paywall when the user has no billing subscription', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({ hasBillingSubscription: false } as any);
    renderScreen();
    expect(await screen.findByText('PAYWALL')).toBeTruthy();
  });

  it('shows My Subscription when the user already has one', async () => {
    mockedBillingApi.mySubscription.mockResolvedValue({ hasBillingSubscription: true } as any);
    renderScreen();
    expect(await screen.findByText('MY_SUBSCRIPTION')).toBeTruthy();
  });

  describe('the moment after paying for Plus', () => {
    const plus = { planCode: 'PLUS', hasBillingSubscription: true, autoRenew: true, renewalDate: '2027-01-23T06:00:00Z' };

    async function paid() {
      mockedBillingApi.mySubscription.mockResolvedValue({ planCode: 'FREE', hasBillingSubscription: false } as any);
      const view = renderScreen();
      await screen.findByText('PAYWALL');
      expect(screen.queryByTestId('plus-opening')).toBeNull();
      act(() => mockPaywall.props.onPlusPaid!());
      return view;
    }

    it('waits, then opens when the subscription shows as active, over the plan page', async () => {
      const { queryClient } = await paid();
      expect(screen.getByText('Confirming your payment')).toBeTruthy();
      expect(screen.queryByRole('header', { name: 'Plus' })).toBeNull();

      act(() => { queryClient.setQueryData(['my-subscription'], plus); });
      expect(await screen.findByRole('header', { name: 'Plus' })).toBeTruthy();
      expect(screen.getByText('It’s yours, Asha.')).toBeTruthy();
      expect(screen.getByText('Renews on 23 Jan 2027.')).toBeTruthy();
      expect(screen.queryByText('Confirming your payment')).toBeNull();

      fireEvent.press(screen.getByRole('button', { name: 'See your plan' }));
      expect(screen.queryByTestId('plus-opening')).toBeNull();
      expect(screen.getByText('MY_SUBSCRIPTION')).toBeTruthy();
    });

    it('goes to Home', async () => {
      const { queryClient } = await paid();
      act(() => { queryClient.setQueryData(['my-subscription'], plus); });
      fireEvent.press(await screen.findByRole('button', { name: 'Go to Home' }));
      expect(mockNavigate).toHaveBeenCalledWith('Home');
      expect(screen.queryByTestId('plus-opening')).toBeNull();
    });

    it('gives the page back when Plus is not confirmed in time', async () => {
      await paid();
      act(() => mockPaywall.props.onPlusNotConfirmed!());
      expect(screen.queryByTestId('plus-opening')).toBeNull();
      expect(screen.getByText('PAYWALL')).toBeTruthy();
    });
  });
});
