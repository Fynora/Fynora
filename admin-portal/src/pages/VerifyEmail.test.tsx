import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import VerifyEmail from './VerifyEmail';
import { emailVerificationApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  emailVerificationApi: { verify: vi.fn(), resend: vi.fn() },
}));

function renderAt(entry: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('VerifyEmail', () => {
  beforeEach(() => {
    vi.mocked(emailVerificationApi.verify).mockReset();
  });

  it('verifies the link once and says security emails now arrive', async () => {
    vi.mocked(emailVerificationApi.verify).mockResolvedValue({ message: 'Your email has been verified.' });
    renderAt('/verify-email?token=sample-token');

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(screen.getByText(/Security emails about this account now reach you/)).toBeInTheDocument();
    expect(emailVerificationApi.verify).toHaveBeenCalledTimes(1);
    expect(emailVerificationApi.verify).toHaveBeenCalledWith('sample-token');
  });

  it('says the link is for another account when the server refuses this session', async () => {
    vi.mocked(emailVerificationApi.verify).mockRejectedValue({ response: { status: 403, data: { message: 'Sign in' } } });
    renderAt('/verify-email?token=sample-token');

    expect(await screen.findByRole('alert')).toHaveTextContent('for a different admin account');
  });

  it("shows the server's reason for a spent or expired link", async () => {
    vi.mocked(emailVerificationApi.verify).mockRejectedValue(
      { response: { status: 400, data: { message: 'This verification link has expired.' } } });
    renderAt('/verify-email?token=sample-token');

    expect(await screen.findByRole('alert')).toHaveTextContent('This verification link has expired.');
  });

  it('says the server was not reached, not that the link is bad, when there is no response', async () => {
    vi.mocked(emailVerificationApi.verify).mockRejectedValue(new Error('Network Error'));
    renderAt('/verify-email?token=sample-token');

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach Fynora");
  });

  it('calls nothing for a link with no token', async () => {
    renderAt('/verify-email');

    expect(await screen.findByRole('heading', { name: 'This link is incomplete' })).toBeInTheDocument();
    await waitFor(() => expect(emailVerificationApi.verify).not.toHaveBeenCalled());
  });
});
