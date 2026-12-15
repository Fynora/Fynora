import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { peopleApi } from '../../api/endpoints';
import { shareCard } from '../../lib/shareCard';
import { useAskForMoney } from './AskForMoney';

// Hoisted above the imports by babel-jest. Every id and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: { preferences: jest.fn(), setOwnUpiId: jest.fn() },
}));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
// The UPI request names the user (the payee).
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
// Capturing a view and the share sheet are native; shareCard.test.ts covers them.
jest.mock('../../lib/shareCard', () => ({ shareCard: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const preferences = peopleApi.preferences as jest.Mock;
const setOwnUpiId = peopleApi.setOwnUpiId as jest.Mock;
const share = shareCard as jest.Mock;
const copy = Clipboard.setStringAsync as jest.Mock;
const ID = 'user.sample@okbank';
const FULL = 'upi://pay?pa=user.sample%40okbank&pn=Sample%20User&am=1250.00&cu=INR';
const LIMIT_NOTE = 'Each request here can be for up to ₹1,00,000 (some banks allow less). Ask for the rest once this is paid.';
const NOTICE = 'Saved images can pay only up to ₹2,000 in some apps (Google Pay). For more than that, scan the code with the camera or pay to the UPI ID.';

function Host({ owed }: { owed: number }) {
  const { ask, prompt } = useAskForMoney();
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="ask" onPress={() => ask({ label: 'Friend K', owed })}>
        <Text>ask</Text>
      </Pressable>
      {prompt}
    </>
  );
}

function show(owed = 1250, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  render(
    <QueryClientProvider client={client}>
      <Host owed={owed} />
    </QueryClientProvider>,
  );
}

async function openSheet(owed?: number) {
  preferences.mockResolvedValue({ ownUpiId: ID });
  show(owed);
  fireEvent.press(screen.getByRole('button', { name: 'ask' }));
  await screen.findByText('Ask Friend K');
}

beforeEach(() => {
  preferences.mockReset();
  setOwnUpiId.mockReset().mockImplementation(async (ownUpiId: string) => ({ ownUpiId }));
  share.mockReset().mockResolvedValue('shared');
  copy.mockReset().mockResolvedValue(true);
});

describe('useAskForMoney', () => {
  it('opens Ask with the whole amount chosen and the card for it', async () => {
    await openSheet();
    expect(screen.getByText('Owes you ₹1,250.00')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Full ₹1,250.00' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Other amount' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Let them choose' })).not.toBeChecked();
    expect(screen.getByLabelText('Payment QR: ₹1,250.00 to Sample User, user.sample@okbank')).toBeOnTheScreen();
    expect(screen.queryByText(NOTICE)).not.toBeOnTheScreen();
  });

  it('asks for ₹1,00,000 now when more is owed, as one UPI payment can be no more, and says so', async () => {
    await openSheet(150000);
    expect(screen.getByText('Owes you ₹1,50,000.00')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: '₹1,00,000.00 now' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /^Full/ })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Payment QR: ₹1,00,000.00 to Sample User, user.sample@okbank')).toBeOnTheScreen();
    expect(screen.getByText(LIMIT_NOTE)).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('radio', { name: 'Let them choose' }));
    expect(screen.getByText(LIMIT_NOTE)).toBeOnTheScreen();
  });

  it('asks for all of exactly ₹1,00,000, with no note', async () => {
    await openSheet(100000);
    expect(screen.getByRole('radio', { name: 'Full ₹1,00,000.00' })).toBeChecked();
    expect(screen.getByLabelText('Payment QR: ₹1,00,000.00 to Sample User, user.sample@okbank')).toBeOnTheScreen();
    expect(screen.queryByText(LIMIT_NOTE)).not.toBeOnTheScreen();
  });

  it('refuses another amount above ₹1,00,000 even when more is owed', async () => {
    await openSheet(150000);
    fireEvent.press(screen.getByRole('radio', { name: 'Other amount' }));
    fireEvent.changeText(screen.getByLabelText('Amount in rupees'), '120000');
    expect(screen.getByText('Each request here can be for up to ₹1,00,000.00. Ask for the rest once this is paid.')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Payment QR/)).not.toBeOnTheScreen();
  });

  it('shares the card', async () => {
    await openSheet();
    fireEvent.press(screen.getByRole('button', { name: 'Share QR' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("We couldn't make the QR image. Please try again.")).not.toBeOnTheScreen();
  });

  it('says so when the card cannot be made or shared', async () => {
    share.mockResolvedValue('failed');
    await openSheet();
    fireEvent.press(screen.getByRole('button', { name: 'Share QR' }));
    expect(await screen.findByText("We couldn't make the QR image. Please try again.")).toBeOnTheScreen();
  });

  it('asks for another amount, and refuses more than is owed', async () => {
    await openSheet();
    fireEvent.press(screen.getByRole('radio', { name: 'Other amount' }));
    const field = screen.getByLabelText('Amount in rupees');
    fireEvent.changeText(field, '500');
    expect(screen.getByLabelText('Payment QR: ₹500.00 to Sample User, user.sample@okbank')).toBeOnTheScreen();
    fireEvent.changeText(field, '1300');
    expect(screen.getByText('That is more than ₹1,250.00 owed.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Share QR' })).toBeDisabled();
    expect(screen.queryByLabelText(/^Payment QR/)).not.toBeOnTheScreen();
  });

  it('leaves the amount out when the friend chooses it, and warns about saved images', async () => {
    await openSheet();
    fireEvent.press(screen.getByRole('radio', { name: 'Let them choose' }));
    expect(screen.getByLabelText('Payment QR: amount as agreed to Sample User, user.sample@okbank')).toBeOnTheScreen();
    expect(screen.getByText(NOTICE)).toBeOnTheScreen();
  });

  it('does not warn about saved images at exactly ₹2,000', async () => {
    await openSheet(2000);
    expect(screen.queryByText(NOTICE)).not.toBeOnTheScreen();
  });

  it('warns about saved images for ₹2,000.01', async () => {
    await openSheet(2000.01);
    expect(screen.getByText(NOTICE)).toBeOnTheScreen();
  });

  it('copies the UPI id, a reminder and the link', async () => {
    await openSheet();
    fireEvent.press(screen.getByRole('button', { name: 'Copy UPI ID' }));
    await waitFor(() => expect(copy).toHaveBeenLastCalledWith(ID));
    fireEvent.press(screen.getByRole('button', { name: 'Copy reminder' }));
    await waitFor(() => expect(copy).toHaveBeenLastCalledWith("Hi, a reminder that ₹1,250.00 is still open between us. You can pay with the QR I've sent, or to user.sample@okbank."));
    fireEvent.press(screen.getByRole('button', { name: 'Copy UPI link' }));
    await waitFor(() => expect(copy).toHaveBeenLastCalledWith(FULL));
    expect(await screen.findByText('Copied.')).toBeOnTheScreen();
  });

  it('changes the UPI id, one pop-up at a time, and the card uses the new one', async () => {
    await openSheet();
    fireEvent.press(screen.getByRole('button', { name: 'Change UPI ID' }));
    expect(await screen.findByText('Change your UPI ID')).toBeOnTheScreen();
    expect(screen.queryByText('Ask Friend K')).not.toBeOnTheScreen();
    fireEvent.changeText(screen.getByLabelText('Your UPI ID'), 'new.sample@okbank');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOwnUpiId).toHaveBeenCalledWith('new.sample@okbank'));
    expect(await screen.findByLabelText('Payment QR: ₹1,250.00 to Sample User, new.sample@okbank')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Copy UPI link' }));
    await waitFor(() => expect(copy).toHaveBeenLastCalledWith('upi://pay?pa=new.sample%40okbank&pn=Sample%20User&am=1250.00&cu=INR'));
  });

  it('asks once for the UPI id, saves it, then opens Ask', async () => {
    preferences.mockResolvedValue({ ownUpiId: null });
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    const input = await screen.findByLabelText('Your UPI ID');
    fireEvent.changeText(input, ` ${ID} `);
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOwnUpiId).toHaveBeenCalledWith(ID));
    expect(await screen.findByText('Ask Friend K')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Your UPI ID')).not.toBeOnTheScreen();
  });

  it('refuses what is not a UPI id, and saves nothing', async () => {
    preferences.mockResolvedValue({ ownUpiId: null });
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    fireEvent.changeText(await screen.findByLabelText('Your UPI ID'), 'not an id');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Enter a UPI ID like name@bank.")).toBeOnTheScreen();
    expect(setOwnUpiId).not.toHaveBeenCalled();
  });

  it('asks for the UPI id when the saved one cannot be read, rather than failing', async () => {
    preferences.mockRejectedValue(new Error('offline'));
    show();
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    expect(await screen.findByLabelText('Your UPI ID')).toBeOnTheScreen();
  });

  it('uses the UPI id it already has when the saved one cannot be re-read', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['people', 'preferences'], { ownUpiId: ID }, { updatedAt: Date.now() - 10 * 60_000 });
    preferences.mockRejectedValue(new Error('offline'));
    show(1250, client);
    fireEvent.press(screen.getByRole('button', { name: 'ask' }));
    expect(await screen.findByText('Ask Friend K')).toBeOnTheScreen();
    expect(preferences).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Your UPI ID')).not.toBeOnTheScreen();
  });

  it('asks nothing of the server beyond the saved UPI id', async () => {
    await openSheet();
    fireEvent.press(screen.getByRole('button', { name: 'Share QR' }));
    fireEvent.press(screen.getByRole('button', { name: 'Copy reminder' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(preferences).toHaveBeenCalledTimes(1);
    expect(setOwnUpiId).not.toHaveBeenCalled();
  });
});
