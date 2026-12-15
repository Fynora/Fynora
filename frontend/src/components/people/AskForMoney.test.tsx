import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi } from '../../api/endpoints';
import { useAskForMoney } from './AskForMoney';
import type { CardContent } from './PaymentCard';

// Every id and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  peopleApi: { preferences: vi.fn(), setOwnUpiId: vi.fn() },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
// The card draws on a canvas, which jsdom has not got; PaymentCard.test.tsx covers the drawing.
// Here it shows what it was given and hands back a PNG, as the real one does after each redraw.
vi.mock('./PaymentCard', () => ({
  PaymentCard: ({ card, onBlob }: { card: CardContent; onBlob: (b: Blob | null) => void }) => {
    useEffect(() => { onBlob(new Blob(['png'], { type: 'image/png' })); }, [card.url, onBlob]);
    return <div data-testid="card" data-url={card.url} data-amount={String(card.amountPaise)} />;
  },
}));
const preferences = vi.mocked(peopleApi.preferences);
const setOwnUpiId = vi.mocked(peopleApi.setOwnUpiId);
const ID = 'user.sample@okbank';
const FULL = 'upi://pay?pa=user.sample%40okbank&pn=Sample%20User&am=1250.00&cu=INR';

function Host({ owed = 1250 }: { owed?: number }) {
  const { ask, prompt } = useAskForMoney();
  return (
    <>
      <button type="button" onClick={() => ask({ label: 'Friend K', owed })}>ask</button>
      {prompt}
    </>
  );
}

function show(owed?: number, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  render(
    <QueryClientProvider client={client}>
      <Host owed={owed} />
    </QueryClientProvider>,
  );
}

async function openSheet(owed?: number) {
  preferences.mockResolvedValue({ ownUpiId: ID });
  show(owed);
  await userEvent.click(screen.getByRole('button', { name: 'ask' }));
  return screen.findByRole('dialog', { name: 'Ask Friend K' });
}

const LIMIT_NOTE = 'Each request here can be for up to ₹1,00,000 (some banks allow less). Ask for the rest once this is paid.';
const NOTICE = 'Saved images can pay only up to ₹2,000 in some apps (Google Pay). For more than that, scan the code with the camera or pay to the UPI ID.';

let share: ReturnType<typeof vi.fn>;
let canShare: ReturnType<typeof vi.fn>;
let writeText: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  preferences.mockReset();
  setOwnUpiId.mockReset().mockImplementation(async (ownUpiId: string) => ({ ownUpiId }));
  share = vi.fn().mockResolvedValue(undefined);
  canShare = vi.fn().mockReturnValue(true);
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  fetchSpy = vi.spyOn(globalThis, 'fetch');
  URL.createObjectURL = vi.fn(() => 'blob:card');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
  vi.restoreAllMocks();
});

describe('useAskForMoney', () => {
  it('opens Ask with the whole amount chosen and the card for it', async () => {
    const dialog = await openSheet();
    expect(within(dialog).getByText('Owes you ₹1,250.00')).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'Full ₹1,250.00' })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Other amount' })).not.toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Let them choose' })).not.toBeChecked();
    expect(screen.getByTestId('card')).toHaveAttribute('data-url', FULL);
  });

  it('asks for ₹1,00,000 now when more is owed, as one UPI payment can be no more, and says so', async () => {
    const dialog = await openSheet(150000);
    expect(within(dialog).getByText('Owes you ₹1,50,000.00')).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '₹1,00,000.00 now' })).toBeChecked();
    expect(within(dialog).queryByRole('radio', { name: /^Full/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('card')).toHaveAttribute('data-amount', '10000000');
    expect(within(dialog).getByText(LIMIT_NOTE)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Let them choose' }));
    expect(within(dialog).getByText(LIMIT_NOTE)).toBeInTheDocument();
  });

  it('asks for all of exactly ₹1,00,000, with no note', async () => {
    const dialog = await openSheet(100000);
    expect(within(dialog).getByRole('radio', { name: 'Full ₹1,00,000.00' })).toBeChecked();
    expect(screen.getByTestId('card')).toHaveAttribute('data-amount', '10000000');
    expect(within(dialog).queryByText(LIMIT_NOTE)).not.toBeInTheDocument();
  });

  it('refuses another amount above ₹1,00,000 even when more is owed', async () => {
    const dialog = await openSheet(150000);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Other amount' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Amount in rupees' }), '120000');
    expect(await within(dialog).findByText('Each request here can be for up to ₹1,00,000.00. Ask for the rest once this is paid.')).toBeInTheDocument();
    expect(screen.queryByTestId('card')).not.toBeInTheDocument();
  });

  it('shares the card as a PNG file where the browser can share files', async () => {
    const dialog = await openSheet();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Share QR' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const [{ files }] = share.mock.calls[0] as [{ files: File[] }];
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('fynora-payment-request.png');
    expect(files[0].type).toBe('image/png');
  });

  it('offers a download instead where the browser cannot share files', async () => {
    canShare.mockReturnValue(false);
    const dialog = await openSheet();
    const link = await within(dialog).findByRole('link', { name: 'Download QR' });
    expect(link).toHaveAttribute('download', 'fynora-payment-request.png');
    expect(link).toHaveAttribute('href', 'blob:card');
    expect(within(dialog).queryByRole('button', { name: 'Share QR' })).not.toBeInTheDocument();
  });

  it('asks for another amount, and refuses more than is owed', async () => {
    const dialog = await openSheet();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Other amount' }));
    const field = within(dialog).getByRole('textbox', { name: 'Amount in rupees' });
    await userEvent.type(field, '500');
    await waitFor(() => expect(screen.getByTestId('card')).toHaveAttribute('data-amount', '50000'));
    await userEvent.clear(field);
    await userEvent.type(field, '1300');
    expect(await within(dialog).findByText('That is more than ₹1,250.00 owed.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Share QR' })).toBeDisabled();
    expect(screen.queryByTestId('card')).not.toBeInTheDocument();
  });

  it('leaves the amount out when the friend chooses it, and warns about saved images', async () => {
    const dialog = await openSheet();
    expect(within(dialog).queryByText(NOTICE)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Let them choose' }));
    expect(screen.getByTestId('card')).toHaveAttribute('data-url', 'upi://pay?pa=user.sample%40okbank&pn=Sample%20User&cu=INR');
    expect(within(dialog).getByText(NOTICE)).toBeInTheDocument();
  });

  it('does not warn about saved images at exactly ₹2,000', async () => {
    const dialog = await openSheet(2000);
    expect(within(dialog).queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('warns about saved images for ₹2,000.01', async () => {
    const dialog = await openSheet(2000.01);
    expect(within(dialog).getByText(NOTICE)).toBeInTheDocument();
  });

  it('copies the UPI id, a reminder and the link', async () => {
    const dialog = await openSheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy UPI ID' }));
    expect(writeText).toHaveBeenLastCalledWith(ID);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy reminder' }));
    expect(writeText).toHaveBeenLastCalledWith("Hi, a reminder that ₹1,250.00 is still open between us. You can pay with the QR I've sent, or to user.sample@okbank.");
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy UPI link' }));
    expect(writeText).toHaveBeenLastCalledWith(FULL);
    expect(within(dialog).getByRole('status')).toHaveTextContent('Copied.');
  });

  it('changes the UPI id, and the card and link use the new one', async () => {
    const dialog = await openSheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change UPI ID' }));
    const prompt = await screen.findByRole('dialog', { name: 'Change your UPI ID' });
    await userEvent.type(within(prompt).getByRole('textbox', { name: 'Your UPI ID' }), 'new.sample@okbank');
    await userEvent.click(within(prompt).getByRole('button', { name: 'Save' }));
    expect(setOwnUpiId).toHaveBeenCalledWith('new.sample@okbank');
    const again = await screen.findByRole('dialog', { name: 'Ask Friend K' });
    expect(screen.getByTestId('card')).toHaveAttribute('data-url', 'upi://pay?pa=new.sample%40okbank&pn=Sample%20User&am=1250.00&cu=INR');
    await userEvent.click(within(again).getByRole('button', { name: 'Copy UPI link' }));
    expect(writeText).toHaveBeenLastCalledWith('upi://pay?pa=new.sample%40okbank&pn=Sample%20User&am=1250.00&cu=INR');
  });

  it('says so when sharing fails, offers the download, and logs no UPI id', async () => {
    share.mockRejectedValue(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dialog = await openSheet();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Share QR' }));
    expect(await within(dialog).findByText("We couldn't share the QR code. Download it instead.")).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Download QR' })).toBeInTheDocument();
    expect(JSON.stringify(errors.mock.calls)).not.toContain('okbank');
  });

  it('does nothing more when the user closes the share sheet', async () => {
    share.mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }));
    const dialog = await openSheet();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Share QR' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(within(dialog).queryByText("We couldn't share the QR code. Download it instead.")).not.toBeInTheDocument();
  });

  it('asks once for the UPI id, saves it, then opens Ask', async () => {
    preferences.mockResolvedValue({ ownUpiId: null });
    show();
    await userEvent.click(screen.getByRole('button', { name: 'ask' }));
    const prompt = await screen.findByRole('dialog', { name: 'Ask Friend K for ₹1,250' });
    await userEvent.type(within(prompt).getByRole('textbox', { name: 'Your UPI ID' }), ID);
    await userEvent.click(within(prompt).getByRole('button', { name: 'Save' }));
    expect(setOwnUpiId).toHaveBeenCalledWith(ID);
    await screen.findByRole('dialog', { name: 'Ask Friend K' });
    expect(screen.getByTestId('card')).toHaveAttribute('data-url', FULL);
  });

  it('refuses what is not a UPI id, and saves nothing', async () => {
    preferences.mockResolvedValue({ ownUpiId: null });
    show();
    await userEvent.click(screen.getByRole('button', { name: 'ask' }));
    const prompt = await screen.findByRole('dialog', { name: 'Ask Friend K for ₹1,250' });
    await userEvent.type(within(prompt).getByRole('textbox', { name: 'Your UPI ID' }), 'not an id');
    await userEvent.click(within(prompt).getByRole('button', { name: 'Save' }));
    expect(await within(prompt).findByRole('alert')).toHaveTextContent("Enter a UPI ID like name@bank.");
    expect(setOwnUpiId).not.toHaveBeenCalled();
  });

  it('asks for the UPI id when the saved one cannot be read, rather than failing', async () => {
    preferences.mockRejectedValue(new Error('offline'));
    show();
    await userEvent.click(screen.getByRole('button', { name: 'ask' }));
    expect(await screen.findByRole('dialog', { name: 'Ask Friend K for ₹1,250' })).toBeInTheDocument();
  });

  it('uses the UPI id it already has when the saved one cannot be re-read', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['people', 'preferences'], { ownUpiId: ID }, { updatedAt: Date.now() - 10 * 60_000 });
    preferences.mockRejectedValue(new Error('offline'));
    show(undefined, client);
    await userEvent.click(screen.getByRole('button', { name: 'ask' }));
    expect(await screen.findByRole('dialog', { name: 'Ask Friend K' })).toBeInTheDocument();
    expect(preferences).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Ask Friend K for ₹1,250' })).not.toBeInTheDocument();
  });

  it('makes no request of its own beyond reading the saved UPI id', async () => {
    const dialog = await openSheet();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Share QR' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy reminder' }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(preferences).toHaveBeenCalledTimes(1);
    expect(setOwnUpiId).not.toHaveBeenCalled();
  });
});
