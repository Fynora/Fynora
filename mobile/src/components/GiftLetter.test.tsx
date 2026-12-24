import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { billingApi, type MySubscription, type PlusGiftLetter } from '../api/endpoints';
import { AppCoveredProvider } from './AppModal';
import { GiftLetter, resetGiftLetterForTests } from './GiftLetter';

const mockAuth = { onboardingCompleted: true, referralPromptPending: false, fullName: 'Asha Rao' as string | null };
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockAuth }));

const mockNavigate = jest.fn();
const mockFocus = { focused: true };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useIsFocused: () => mockFocus.focused,
}));
jest.mock('../api/endpoints', () => ({ billingApi: { mySubscription: jest.fn(), giftSeen: jest.fn() } }));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));

const api = billingApi as jest.Mocked<typeof billingApi>;
const gift: PlusGiftLetter = {
  giftId: '11111111-1111-4111-8111-111111111111', months: 3, endsAt: '2099-03-05T06:30:00Z', seenOnWeb: false, seenOnPhone: false,
};

function answer(giftLetter?: PlusGiftLetter | null) {
  api.mySubscription.mockResolvedValue({ planCode: 'FREE', giftLetter } as MySubscription);
}

function renderLetter({ suppressed = false, covered = false } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const tree = (now: { suppressed: boolean; covered: boolean }) => (
    <QueryClientProvider client={client}>
      <AppCoveredProvider value={now.covered}><GiftLetter suppressed={now.suppressed} /></AppCoveredProvider>
    </QueryClientProvider>
  );
  const view = render(tree({ suppressed, covered }));
  return { client, unmount: view.unmount, now: (next: { suppressed: boolean; covered: boolean }) => view.rerender(tree(next)) };
}

async function settled(client: QueryClient) {
  await waitFor(() => expect(client.getQueryState(['my-subscription'])?.status).toBe('success'));
  await act(async () => {});
}

beforeEach(() => {
  resetGiftLetterForTests();
  Object.assign(mockAuth, { onboardingCompleted: true, referralPromptPending: false, fullName: 'Asha Rao' });
  mockFocus.focused = true;
  mockNavigate.mockReset();
  api.mySubscription.mockReset();
  api.giftSeen.mockReset().mockResolvedValue(undefined);
  answer(gift);
});

it('opens on Home, addressed to the customer, and is saved as seen once', async () => {
  const { client } = renderLetter();

  expect(await screen.findByText('Three months of Plus, with our thanks.')).toBeTruthy();
  expect(screen.getByText('For Asha')).toBeTruthy();
  expect(screen.getByText('It’s already on, with nothing to pay.\nIt ends by itself on 5 Mar 2099.')).toBeTruthy();
  await waitFor(() => expect(client.getQueryData<MySubscription>(['my-subscription'])?.giftLetter?.seenOnPhone).toBe(true));
  expect(api.giftSeen).toHaveBeenCalledTimes(1);
  expect(api.giftSeen).toHaveBeenCalledWith(gift.giftId);
  // Saving it does not close it.
  expect(screen.getByTestId('gift-letter')).toBeTruthy();
});

it('closes on "Open Fynora" and does not come back', async () => {
  const first = renderLetter();
  fireEvent.press(await screen.findByRole('button', { name: 'Open Fynora' }));
  expect(screen.queryByTestId('gift-letter')).toBeNull();
  first.unmount();

  const second = renderLetter();
  await settled(second.client);
  expect(screen.queryByTestId('gift-letter')).toBeNull();
});

it('goes to Subscription from "See what’s included"', async () => {
  renderLetter();
  fireEvent.press(await screen.findByRole('button', { name: 'See what’s included' }));
  expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'Subscription', initial: false });
  expect(screen.queryByTestId('gift-letter')).toBeNull();
});

it('is not used up behind the lock screen: it opens, and is saved, after the unlock', async () => {
  const view = renderLetter({ covered: true });
  await settled(view.client);
  expect(screen.queryByTestId('gift-letter')).toBeNull();
  expect(api.giftSeen).not.toHaveBeenCalled();

  view.now({ suppressed: false, covered: false });
  expect(await screen.findByTestId('gift-letter')).toBeTruthy();
  expect(api.giftSeen).toHaveBeenCalledTimes(1);
});

it('waits for a sheet on Home to close', async () => {
  const view = renderLetter({ suppressed: true });
  await settled(view.client);
  expect(screen.queryByTestId('gift-letter')).toBeNull();
  view.now({ suppressed: false, covered: false });
  expect(await screen.findByTestId('gift-letter')).toBeTruthy();
});

it('a save that failed is tried again on the next answer, without opening the letter again', async () => {
  api.giftSeen.mockRejectedValue(new Error('offline'));
  const { client } = renderLetter();
  fireEvent.press(await screen.findByRole('button', { name: 'Open Fynora' }));
  await act(async () => {});
  const before = api.giftSeen.mock.calls.length;

  answer({ ...gift, endsAt: '2099-03-05T06:30:01Z' });
  await act(async () => { await client.invalidateQueries({ queryKey: ['my-subscription'] }); });
  await waitFor(() => expect(api.giftSeen.mock.calls.length).toBe(before + 1));
  expect(screen.queryByTestId('gift-letter')).toBeNull();
});

it.each<[string, PlusGiftLetter | null | undefined, () => void]>([
  ['already seen on the phone', { ...gift, seenOnPhone: true }, () => {}],
  ['no gift', null, () => {}],
  ['an older server', undefined, () => {}],
  ['a gift that has ended', { ...gift, endsAt: '2020-01-01T00:00:00Z' }, () => {}],
  ['another tab', gift, () => { mockFocus.focused = false; }],
  ['setup not finished', gift, () => { mockAuth.onboardingCompleted = false; }],
  ['the referral-code question', gift, () => { mockAuth.referralPromptPending = true; }],
])('stays away: %s', async (_name, letter, arrange) => {
  answer(letter);
  arrange();
  const { client } = renderLetter();
  await settled(client);
  expect(screen.queryByTestId('gift-letter')).toBeNull();
  expect(api.giftSeen).not.toHaveBeenCalled();
});

it('still opens on the phone after the web has shown it, and greets nobody when there is no name', async () => {
  answer({ ...gift, seenOnWeb: true });
  mockAuth.fullName = null;
  renderLetter();
  expect(await screen.findByTestId('gift-letter')).toBeTruthy();
  expect(screen.queryByText(/^For /)).toBeNull();
});
