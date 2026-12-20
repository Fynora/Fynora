import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import VerifyEmail from './VerifyEmail';
import { useAuth } from '../context/AuthContext';
import { authApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({ authApi: { verifyEmail: vi.fn() } }));
vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }));

function renderVerifyEmail(token: string | null, { signedIn = false } = {}) {
  vi.mocked(useAuth).mockReturnValue({ token: signedIn ? 'tok' : null } as ReturnType<typeof useAuth>);
  const path = token ? `/verify-email?token=${token}` : '/verify-email';
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/verify-email" element={<VerifyEmail />} /></Routes>
    </MemoryRouter>
  );
  return userEvent.setup();
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('VerifyEmail', () => {
  beforeEach(() => {
    vi.mocked(authApi.verifyEmail).mockReset().mockResolvedValue({ message: 'Your email has been verified.' });
  });

  it('says it is checking, then that the email is verified', async () => {
    renderVerifyEmail('real-token');
    expect(screen.getByRole('heading', { level: 1, name: 'Verifying your email…' })).toBeInTheDocument();

    expect(await heading('Email verified')).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(authApi.verifyEmail).toHaveBeenCalledExactlyOnceWith('real-token');
    expect(screen.getByRole('link', { name: 'Continue to sign in' })).toHaveAttribute('href', '/auth');
  });

  // The link sent by sign-up only works in a signed-in browser, so this is the usual reader.
  it('sends someone who is already signed in to the app, not to a sign-in form', async () => {
    renderVerifyEmail('real-token', { signedIn: true });

    await heading('Email verified');
    expect(screen.getByRole('link', { name: 'Continue to Fynora' })).toHaveAttribute('href', '/app');
    expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument();
  });

  it('shows the reason a link was refused, with the way to sign in and no pointless retry', async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue({
      response: { status: 400, data: { message: 'This verification link has expired.' } },
    });
    renderVerifyEmail('stale-token');

    await heading("We couldn't verify your email");
    expect(screen.getByText('This verification link has expired.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/auth');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('points a signed-in reader to their profile, where a new link can be sent', async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue({
      response: { status: 400, data: { message: 'This verification link has expired.' } },
    });
    renderVerifyEmail('stale-token', { signedIn: true });

    expect(await screen.findByRole('link', { name: 'Go to your profile' })).toHaveAttribute('href', '/app/profile');
  });

  it('does not call a good link invalid when the connection failed, and lets them try again', async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValueOnce(new Error('Network Error'));
    const user = renderVerifyEmail('real-token');

    expect(await screen.findByText("We couldn't reach Fynora. Check your connection and try again.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await heading('Email verified')).toHaveFocus();
    expect(authApi.verifyEmail).toHaveBeenCalledTimes(2);
  });

  it('shows an error immediately, with no API call, when the link has no token at all', () => {
    renderVerifyEmail(null);

    expect(screen.getByRole('heading', { level: 1, name: 'This link is incomplete' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeInTheDocument();
    expect(authApi.verifyEmail).not.toHaveBeenCalled();
  });
});
