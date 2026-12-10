import { Pressable, Share, Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi } from '../../api/endpoints';
import { askMessage, useAskForMoney } from './AskForMoney';

// Hoisted above the imports by babel-jest. Every id and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: { preferences: jest.fn(), setOwnUpiId: jest.fn() },
}));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
// The UPI request names the user (the payee).
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));

const preferences = peopleApi.preferences as jest.Mock;
const setOwnUpiId = peopleApi.setOwnUpiId as jest.Mock;
let share: jest.SpyInstance;

function Host() {
  const { ask, prompt } = useAskForMoney();
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="ask" onPress={() => ask({ label: 'Friend K', owed: 500 })}>
        <Text>ask</Text>
      </Pressable>
      {prompt}
    </>
  );
}

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <Host />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  preferences.mockReset();
  setOwnUpiId.mockReset().mockImplementation(async (ownUpiId: string) => ({ ownUpiId }));
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
});

afterEach(() => share.mockRestore());

describe('askMessage', () => {
  it('says what is open and gives the link, with paise only when there are some', () => {
    expect(askMessage('upi://x', 21433)).toBe('Hi, a reminder that ₹21,433 is still open between us. Pay here: upi://x');
    expect(askMessage('upi://x', 1234.5)).toBe('Hi, a reminder that ₹1,234.50 is still open between us. Pay here: upi://x');
  });
});

describe('useAskForMoney', () => {
  it('shares the request at once when the UPI id is already saved, and sends nothing itself', async () => {
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: 'Hi, a reminder that ₹500 is still open between us. Pay here: upi://pay?pa=user.sample%40okbank&pn=Sample%20User&am=500.00&cu=INR' }));
    expect(setOwnUpiId).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Your UPI id')).toBeNull();
  });

  it('asks once for the UPI id, saves it, then shares', async () => {
    preferences.mockResolvedValue({ ownUpiId: null });
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    const input = await screen.findByLabelText('Your UPI id');
    expect(share).not.toHaveBeenCalled();
    fireEvent.changeText(input, ' user.sample@okbank ');
    fireEvent.press(screen.getByRole('button', { name: 'Save and share' }));
    await waitFor(() => expect(setOwnUpiId).toHaveBeenCalledWith('user.sample@okbank'));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: 'Hi, a reminder that ₹500 is still open between us. Pay here: upi://pay?pa=user.sample%40okbank&pn=Sample%20User&am=500.00&cu=INR' }));
    await waitFor(() => expect(screen.queryByLabelText('Your UPI id')).toBeNull());
  });

  it('refuses what is not a UPI id, and saves nothing', async () => {
    preferences.mockResolvedValue({ ownUpiId: null });
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    fireEvent.changeText(await screen.findByLabelText('Your UPI id'), 'not an id');
    fireEvent.press(screen.getByRole('button', { name: 'Save and share' }));
    expect(await screen.findByText("That doesn't look like a UPI id, such as name@bank.")).toBeTruthy();
    expect(setOwnUpiId).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  });

  it('asks for the UPI id when the saved one cannot be read, rather than failing', async () => {
    preferences.mockRejectedValue(new Error('offline'));
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    expect(await screen.findByLabelText('Your UPI id')).toBeTruthy();
  });
});
