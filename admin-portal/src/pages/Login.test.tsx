import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Login from './Login';
import { useAdminAuth, AdminAccessError } from '../context/AdminAuthContext';
import { mockAdminAuthState } from '../test/mockAdminAuth';
import { setupApi } from '../api/endpoints';
import { AUTH_MFA_REQUIRED } from '../api/errorCodes';
import { PasskeyCancelled, passkeysSupported } from '../lib/passkeys';

// Real AdminAccessError kept (not replaced), not just useAdminAuth mocked -- Login.tsx does
// `err instanceof AdminAccessError` in its login() catch block to decide whether to start the
// MFA-challenge step; a mocked-away class would make that check always false.
vi.mock('../context/AdminAuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context/AdminAuthContext')>();
  return { ...actual, useAdminAuth: vi.fn() };
});
vi.mock('../api/endpoints', () => ({
  setupApi: { status: vi.fn() },
}));
// jsdom has no WebAuthn, so the passkey button is hidden unless a test says the browser has it.
// PasskeyCancelled stays real: Login.tsx tells a closed prompt apart with instanceof.
vi.mock('../lib/passkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/passkeys')>()),
  passkeysSupported: vi.fn(() => false),
}));

function renderLogin(state?: { message?: string }) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/login', state }]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/setup" element={<div>Setup page</div>} />
        <Route path="/verify-phone" element={<div>Verify phone page</div>} />
        <Route path="/" element={<div>Dashboard page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Login', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login: vi.fn() }));
    vi.mocked(setupApi.status).mockReset();
  });

  it('redirects to /setup when the platform has never been initialized', async () => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: true, installationKeyAvailable: true });

    renderLogin();

    await waitFor(() => expect(screen.getByText('Setup page')).toBeInTheDocument());
  });

  it('shows the normal sign-in form once setup has already been completed', async () => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });

    renderLogin();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
    expect(screen.queryByText('Setup page')).not.toBeInTheDocument();
  });

  it('still renders the sign-in form if the setup status check itself fails', async () => {
    // A backend that's briefly unreachable must never trap the login page from rendering at all.
    vi.mocked(setupApi.status).mockRejectedValue(new Error('network error'));

    renderLogin();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
  });

  it('redirects straight to the dashboard when already signed in and verified', async () => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: 'existing-token', phoneVerified: true, login: vi.fn() }));

    renderLogin();

    await waitFor(() => expect(screen.getByText('Dashboard page')).toBeInTheDocument());
  });

  it('redirects to phone verification when signed in but not yet verified', async () => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: 'existing-token', phoneVerified: false, login: vi.fn() }));

    renderLogin();

    await waitFor(() => expect(screen.getByText('Verify phone page')).toBeInTheDocument());
  });

  // This page previously never read location.state at all -- ResetPassword.tsx's
  // navigate('/login', { state: { message } }) on a successful reset did nothing, so an admin who
  // reset their password landed here with zero acknowledgment it worked.
  it('shows the confirmation message when arriving with router state from a password reset', async () => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });

    renderLogin({ message: 'Password reset successfully. Please sign in using your new password.' });

    expect(await screen.findByText(/password reset successfully/i)).toBeInTheDocument();
  });

  it('shows no banner on an ordinary, direct visit with no router state', async () => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });

    renderLogin();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
    expect(screen.queryByText(/please sign in using your new password/i)).not.toBeInTheDocument();
  });

  // Admin MFA UI (SEC-03): login() rejecting with AUTH_MFA_REQUIRED means the password was
  // correct and this is a second step to start, not a failure to display.
  describe('two-factor authentication', () => {
    async function submitCredentials(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByLabelText('Email or phone'), 'admin@finora.test');
      await user.type(screen.getByLabelText('Password'), 'correct-horse-battery-staple');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
    }

    it('starts the code-entry step when login() comes back AUTH_MFA_REQUIRED', async () => {
      const user = userEvent.setup();
      vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
      const login = vi.fn().mockRejectedValue(
        new AdminAccessError('MFA required.', AUTH_MFA_REQUIRED, { mfaChallengeToken: 'chal-123' }));
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login }));

      renderLogin();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
      await submitCredentials(user);

      expect(await screen.findByText('Two-factor authentication')).toBeInTheDocument();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    });

    it('signs in once the code is verified', async () => {
      const user = userEvent.setup();
      vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
      const login = vi.fn().mockRejectedValue(
        new AdminAccessError('MFA required.', AUTH_MFA_REQUIRED, { mfaChallengeToken: 'chal-123' }));
      const completeMfaChallenge = vi.fn().mockResolvedValue(true);
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login, completeMfaChallenge }));

      renderLogin();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
      await submitCredentials(user);
      await screen.findByText('Two-factor authentication');

      await user.type(screen.getByLabelText('Code'), '123456');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(completeMfaChallenge).toHaveBeenCalledWith('chal-123', '123456');
      await waitFor(() => expect(screen.getByText('Dashboard page')).toBeInTheDocument());
    });

    it('shows an error and lets the admin retry on a wrong code', async () => {
      const user = userEvent.setup();
      vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
      const login = vi.fn().mockRejectedValue(
        new AdminAccessError('MFA required.', AUTH_MFA_REQUIRED, { mfaChallengeToken: 'chal-123' }));
      const completeMfaChallenge = vi.fn().mockRejectedValue(
        new AdminAccessError("That code didn't work. Check your authenticator app and try again."));
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login, completeMfaChallenge }));

      renderLogin();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
      await submitCredentials(user);
      await screen.findByText('Two-factor authentication');

      await user.type(screen.getByLabelText('Code'), '000000');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByText(/that code didn't work/i)).toBeInTheDocument();
      // Still on the code-entry step, not bounced back to a failure-only message.
      expect(screen.getByLabelText('Code')).toBeInTheDocument();
    });

    it('returns to the sign-in form when "Back to sign in" is clicked', async () => {
      const user = userEvent.setup();
      vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
      const login = vi.fn().mockRejectedValue(
        new AdminAccessError('MFA required.', AUTH_MFA_REQUIRED, { mfaChallengeToken: 'chal-123' }));
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login }));

      renderLogin();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
      await submitCredentials(user);
      await screen.findByText('Two-factor authentication');

      await user.click(screen.getByRole('button', { name: 'Back to sign in' }));

      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(screen.queryByText('Two-factor authentication')).not.toBeInTheDocument();
    });
  });
});

describe('Login — back to the page that was opened', () => {
  function renderAt(entry: string) {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/held-statements/:heldId" element={<div>Held statement page</div>} />
          <Route path="/verify-email" element={<div>Verify email page</div>} />
          <Route path="/verify-phone" element={<div>Verify phone page</div>} />
          <Route path="/" element={<div>Dashboard page</div>} />
        </Routes>
      </MemoryRouter>
    );
  }

  async function signIn(user: ReturnType<typeof userEvent.setup>) {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
    await user.type(screen.getByLabelText('Email or phone'), 'admin@finora.test');
    await user.type(screen.getByLabelText('Password'), 'correct-horse-battery-staple');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  }

  beforeEach(() => {
    vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
  });

  it('opens the linked page after signing in', async () => {
    const user = userEvent.setup();
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login: vi.fn().mockResolvedValue(true) }));

    renderAt('/login?next=%2Fheld-statements%2FHLD-2026-100001');
    await signIn(user);

    expect(await screen.findByText('Held statement page')).toBeInTheDocument();
  });

  it('opens an email verification link even before the phone is verified, so its token is not lost', async () => {
    const user = userEvent.setup();
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login: vi.fn().mockResolvedValue(false) }));

    renderAt('/login?next=%2Fverify-email%3Ftoken%3Dsample-token');
    await signIn(user);

    expect(await screen.findByText('Verify email page')).toBeInTheDocument();
  });

  it('still sends an unverified admin to phone verification for any other linked page', async () => {
    const user = userEvent.setup();
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login: vi.fn().mockResolvedValue(false) }));

    renderAt('/login?next=%2Fheld-statements%2FHLD-2026-100001');
    await signIn(user);

    expect(await screen.findByText('Verify phone page')).toBeInTheDocument();
  });

  it('opens the linked page after the two-factor code too', async () => {
    const user = userEvent.setup();
    const login = vi.fn().mockRejectedValue(
      new AdminAccessError('MFA required.', AUTH_MFA_REQUIRED, { mfaChallengeToken: 'chal-123' }));
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
      token: null, login, completeMfaChallenge: vi.fn().mockResolvedValue(true),
    }));

    renderAt('/login?next=%2Fheld-statements%2FHLD-2026-100001');
    await signIn(user);
    await user.type(await screen.findByLabelText(/code/i), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('Held statement page')).toBeInTheDocument();
  });

  it('goes to the linked page when already signed in', async () => {
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: 'existing-token', phoneVerified: true, login: vi.fn() }));

    renderAt('/login?next=%2Fheld-statements%2FHLD-2026-100001');

    expect(await screen.findByText('Held statement page')).toBeInTheDocument();
  });

  it('ignores a next that points off the site', async () => {
    const user = userEvent.setup();
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login: vi.fn().mockResolvedValue(true) }));

    renderAt('/login?next=%2F%2Fevil.example%2Fsteal');
    await signIn(user);

    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
  });

  it('still sends an unverified admin to phone verification first', async () => {
    const user = userEvent.setup();
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login: vi.fn().mockResolvedValue(false) }));

    renderAt('/login?next=%2Fheld-statements%2FHLD-2026-100001');
    await signIn(user);

    expect(await screen.findByText('Verify phone page')).toBeInTheDocument();
  });

  describe('passkey sign-in', () => {
    beforeEach(() => {
      vi.mocked(setupApi.status).mockResolvedValue({ setupRequired: false, installationKeyAvailable: true });
    });

    it('offers no passkey button where the browser cannot use passkeys', async () => {
      vi.mocked(passkeysSupported).mockReturnValue(false);
      renderLogin();
      await screen.findByRole('button', { name: 'Sign in' });
      expect(screen.queryByRole('button', { name: /passkey/i })).not.toBeInTheDocument();
    });

    it('signs in with a passkey alone and goes to the dashboard', async () => {
      vi.mocked(passkeysSupported).mockReturnValue(true);
      const loginWithPasskey = vi.fn().mockResolvedValue(true);
      const login = vi.fn();
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({ token: null, login, loginWithPasskey }));
      renderLogin();

      await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));

      await waitFor(() => expect(screen.getByText('Dashboard page')).toBeInTheDocument());
      expect(loginWithPasskey).toHaveBeenCalledTimes(1);
      expect(login).not.toHaveBeenCalled();
    });

    it('goes to phone verification when the passkey account still needs it', async () => {
      vi.mocked(passkeysSupported).mockReturnValue(true);
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
        token: null, loginWithPasskey: vi.fn().mockResolvedValue(false) }));
      renderLogin();

      await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));

      await waitFor(() => expect(screen.getByText('Verify phone page')).toBeInTheDocument());
    });

    it('says nothing when the passkey prompt is closed', async () => {
      vi.mocked(passkeysSupported).mockReturnValue(true);
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
        token: null, loginWithPasskey: vi.fn().mockRejectedValue(new PasskeyCancelled()) }));
      renderLogin();

      const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
      await userEvent.click(button);

      await waitFor(() => expect(button).toBeEnabled());
      expect(screen.queryByText(/didn't work/i)).not.toBeInTheDocument();
      expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument();
    });

    it("shows the server's reason when the passkey is refused", async () => {
      vi.mocked(passkeysSupported).mockReturnValue(true);
      vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
        token: null,
        loginWithPasskey: vi.fn().mockRejectedValue(
          new AdminAccessError("That passkey didn't work. Try again, or sign in with your password.")),
      }));
      renderLogin();

      await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));

      expect(await screen.findByText(/That passkey didn't work/)).toBeInTheDocument();
    });
  });
});
