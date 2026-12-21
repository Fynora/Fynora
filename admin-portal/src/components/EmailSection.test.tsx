import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EmailSection } from './EmailSection';
import { emailVerificationApi, userApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  userApi: { get: vi.fn() },
  emailVerificationApi: { verify: vi.fn(), resend: vi.fn() },
}));

const notifySuccess = vi.fn();
const notifyError = vi.fn();
vi.mock('../context/NotificationContext', () => ({
  useNotify: () => ({ success: notifySuccess, error: notifyError }),
}));

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EmailSection />
    </QueryClientProvider>,
  );
}

const ME = { email: 'admin@example.com', phoneNumber: null, signInMethod: 'PASSWORD' as const };

describe('EmailSection', () => {
  beforeEach(() => {
    vi.mocked(userApi.get).mockReset();
    vi.mocked(emailVerificationApi.resend).mockReset();
    notifySuccess.mockReset();
    notifyError.mockReset();
  });

  it('says an unverified address gets no security emails and sends the link again', async () => {
    const user = userEvent.setup();
    vi.mocked(userApi.get).mockResolvedValue({ ...ME, emailVerified: false });
    vi.mocked(emailVerificationApi.resend).mockResolvedValue({ alreadyVerified: false, message: 'Sent' });
    renderSection();

    expect(await screen.findByText('Not verified')).toBeInTheDocument();
    expect(screen.getByText(/sent only to a verified address/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send the link again' }));

    await waitFor(() => expect(notifySuccess).toHaveBeenCalledWith(expect.stringContaining('We sent a new link')));
  });

  it('shows a verified address with nothing to do', async () => {
    vi.mocked(userApi.get).mockResolvedValue({ ...ME, emailVerified: true });
    renderSection();

    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send the link again' })).not.toBeInTheDocument();
  });

  it("reports the server's reason when the link can't be sent (the resend limit)", async () => {
    const user = userEvent.setup();
    vi.mocked(userApi.get).mockResolvedValue({ ...ME, emailVerified: false });
    vi.mocked(emailVerificationApi.resend).mockRejectedValue(
      { response: { data: { message: 'Too many verification emails. Try again later.' } } });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Send the link again' }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Too many verification emails. Try again later.'));
  });
});
