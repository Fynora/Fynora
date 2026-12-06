import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlusGiftSection, expectedEnd } from './PlusGiftSection';
import { adminPlusGiftApi } from '../../api/endpoints';
import type { PlusGiftState } from '../../types';

vi.mock('../../api/endpoints', () => ({
  adminPlusGiftApi: { get: vi.fn(), grant: vi.fn(), sendEmail: vi.fn() },
}));
vi.mock('../../context/NotificationContext', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn() }),
}));

const none: PlusGiftState = {
  giftId: null, running: false, startedAt: null, endsAt: null, emailSentAt: null, blockedReason: null,
};
const running: PlusGiftState = {
  giftId: 'g1', running: true, startedAt: '2026-12-05T10:00:00Z', endsAt: '2027-03-05T10:00:00Z',
  emailSentAt: null, blockedReason: 'This customer already has a gift of Plus running.',
};

function renderSection(canManage = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PlusGiftSection userId="u1" canManage={canManage} />
    </QueryClientProvider>,
  );
}

describe('PlusGiftSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lets the admin pick 1 to 12 months and gives the gift only after confirming', async () => {
    vi.mocked(adminPlusGiftApi.get).mockResolvedValue(none);
    vi.mocked(adminPlusGiftApi.grant).mockResolvedValue(running);
    renderSection();

    const picker = await screen.findByRole('combobox', { name: 'Months of Plus' });
    expect(picker.querySelectorAll('option')).toHaveLength(12);
    expect(picker).toHaveValue('3');

    const give = screen.getByRole('button', { name: 'Gift Plus' });
    expect(give).toBeDisabled(); // a reason is required
    await userEvent.selectOptions(picker, '6');
    await userEvent.type(screen.getByRole('textbox', { name: 'Reason' }), 'early customer');
    await userEvent.click(give);

    expect(screen.getByText(/free for 6 months/i)).toBeInTheDocument();
    expect(screen.getByText(/phone gets a push notification now/i)).toBeInTheDocument();
    expect(adminPlusGiftApi.grant).not.toHaveBeenCalled();
    const confirmButtons = screen.getAllByRole('button', { name: 'Gift Plus' });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(adminPlusGiftApi.grant).toHaveBeenCalledWith('u1', 6, 'early customer'));
    expect(await screen.findByText(/plus gift running/i)).toBeInTheDocument();
  });

  it('offers the email once a gift runs, not before, and not twice', async () => {
    vi.mocked(adminPlusGiftApi.get).mockResolvedValue(running);
    vi.mocked(adminPlusGiftApi.sendEmail).mockResolvedValue({ ...running, emailSentAt: '2026-12-05T11:00:00Z' });
    renderSection();

    await userEvent.click(await screen.findByRole('button', { name: /send gift email/i }));
    expect(adminPlusGiftApi.sendEmail).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Send email' }));

    await waitFor(() => expect(adminPlusGiftApi.sendEmail).toHaveBeenCalledWith('u1'));
    expect(await screen.findByText(/^Sent /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send gift email/i })).not.toBeInTheDocument();
    // A running gift blocks a second one: no picker.
    expect(screen.queryByRole('combobox', { name: 'Months of Plus' })).not.toBeInTheDocument();
  });

  it('shows the gift but no buttons without the manage permission', async () => {
    vi.mocked(adminPlusGiftApi.get).mockResolvedValue(running);
    renderSection(false);

    expect(await screen.findByText(/plus gift running/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send gift email/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gift Plus' })).not.toBeInTheDocument();
  });

  it('says why a gift cannot be given', async () => {
    vi.mocked(adminPlusGiftApi.get).mockResolvedValue({ ...none, blockedReason: 'This customer already has Plus on their subscription.' });
    renderSection();

    expect(await screen.findByText(/already has plus on their subscription/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gift Plus' })).not.toBeInTheDocument();
  });

  it('works out the end date on the calendar, in India time', () => {
    expect(expectedEnd(3, new Date('2026-12-05T10:00:00Z'))).toMatch(/^5 Mar 2027$/);
    // Same as Java's plusMonths: a day the month lacks falls back to its last day.
    expect(expectedEnd(1, new Date('2027-01-31T10:00:00Z'))).toMatch(/^28 Feb 2027$/);
    expect(expectedEnd(12, new Date('2026-12-05T10:00:00Z'))).toMatch(/^5 Dec 2027$/);
    // 20:00 UTC on 5 Dec is already 6 Dec in India.
    expect(expectedEnd(3, new Date('2026-12-05T20:00:00Z'))).toMatch(/^6 Mar 2027$/);
  });
  it('says so when the gift state cannot be loaded', async () => {
    vi.mocked(adminPlusGiftApi.get).mockRejectedValue(new Error('network'));
    renderSection();
    expect(await screen.findByRole('alert')).toHaveTextContent("Could not load this customer's gift.");
    expect(screen.queryByRole('button', { name: 'Gift Plus' })).toBeNull();
  });
});
