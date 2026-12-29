import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider, useAuth } from './AuthContext';
import { authApi, userApi } from '../api/endpoints';
import { getAccessToken, setAccessToken } from '../api/client';
import { AUTH_CHANGED_EVENT } from './ThemeContext';
import { activationAnsweredToday, markActivationAnsweredToday } from '../lib/activationQuestions';

/**
 * AuthContext itself had no direct test -- every other test in this codebase mocks useAuth()
 * wholesale (see ProtectedRoute.test.tsx's own comment on why that's the right call for a
 * component that only *consumes* auth state). That leaves the actual session logic in this file
 * -- what login()/register()/logout() persist to storage, and that logout() never lets a failed
 * network call block clearing the local session -- with no coverage of its own. This file closes
 * that gap by rendering the real AuthProvider against a mocked authApi.
 */

vi.mock('../api/endpoints', () => ({
  authApi: {
    login: vi.fn(), register: vi.fn(), logout: vi.fn(), google: vi.fn(), apple: vi.fn(), refresh: vi.fn(),
    otpEmailRequest: vi.fn(), otpEmailLogin: vi.fn(), otpPhoneLogin: vi.fn(),
  },
  userApi: { get: vi.fn() },
}));

const AUTH_RESPONSE = {
  token: 'access-token-1',
  refreshToken: 'refresh-token-1',
  email: 'jane@example.com',
  fullName: 'Jane Doe',
  phoneVerified: true,
  maskedPhone: null,
  onboardingCompleted: true,
};

/** Exercises the real hook through a small harness, same pattern other hook-focused tests in
 *  this codebase use when there's no dedicated page already wired up to the flow being tested. */
function Harness() {
  const {
    token, bootstrapping, email, fullName, phoneVerified, onboardingCompleted,
    login, register, loginWithGoogle, loginWithApple, logout, setOnboardingCompleted,
    loginWithEmailOtpRequest, loginWithEmailOtpVerify, loginWithPhoneOtp,
    referralPromptPending, dismissReferralPrompt,
  } = useAuth();
  return (
    <div>
      <p data-testid="token">{token ?? 'none'}</p>
      <p data-testid="bootstrapping">{String(bootstrapping)}</p>
      <p data-testid="email">{email ?? 'none'}</p>
      <p data-testid="fullName">{fullName ?? 'none'}</p>
      <p data-testid="phoneVerified">{String(phoneVerified)}</p>
      <p data-testid="onboardingCompleted">{String(onboardingCompleted)}</p>
      <p data-testid="referralPromptPending">{String(referralPromptPending)}</p>
      <button onClick={() => void loginWithGoogle('fake-google-id-token', ' abcd1234 ')}>Google with code</button>
      <button onClick={() => void loginWithApple('fake-apple-id-token', null)}>Sign in with Apple</button>
      <button onClick={dismissReferralPrompt}>Dismiss referral prompt</button>
      <button onClick={() => void login('jane@example.com', 'password123')}>Log in</button>
      {/* Phone number matches the synthetic placeholder already used by
          VerifyPhone.test.tsx/ChangePasswordModal.test.tsx elsewhere in this codebase. */}
      <button onClick={() => void register('jane@example.com', 'password123', 'Jane Doe', '+919876543705' /* synthetic-ok */)}>
        Register
      </button>
      <button onClick={() => void loginWithGoogle('fake-google-id-token')}>Sign in with Google</button>
      <button onClick={logout}>Log out</button>
      <button onClick={() => setOnboardingCompleted(true)}>Complete onboarding</button>
      <button onClick={() => void loginWithEmailOtpRequest('jane@example.com')}>Request email OTP</button>
      <button onClick={() => void loginWithEmailOtpVerify('jane@example.com', '482913')}>Verify email OTP</button>
      <button onClick={() => void loginWithPhoneOtp('valid-firebase-token')}>Verify phone OTP</button>
    </div>
  );
}

function renderHarness() {
  return render(
    <AuthProvider>
      <Harness />
    </AuthProvider>
  );
}

describe('AuthContext', () => {
  beforeEach(() => {
    localStorage.clear();
    // SEC-01: the access token now lives in a module-level variable (client.ts), not storage, so
    // localStorage.clear() above no longer resets it between tests -- without this, a token set by
    // one test would leak into the next one's initial state.
    setAccessToken(null);
    vi.mocked(authApi.login).mockReset();
    vi.mocked(authApi.register).mockReset();
    vi.mocked(authApi.logout).mockReset();
    vi.mocked(authApi.google).mockReset();
    // SEC-01: AuthProvider now attempts a silent refresh on every mount (recovering a session
    // from the HttpOnly cookie after a reload -- see AuthContext.tsx's own bootstrap-effect
    // comment). Every test in this file renders AuthProvider, so without a default here each one
    // would hit this real network call. Rejecting by default models "no cookie, not logged in" --
    // the ordinary starting state every test below already assumes; the one test that cares about
    // a successful bootstrap overrides this explicitly.
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue(new Error('no session'));
    vi.mocked(authApi.otpEmailRequest).mockReset();
    vi.mocked(authApi.otpEmailLogin).mockReset();
    vi.mocked(authApi.otpPhoneLogin).mockReset();
    vi.mocked(userApi.get).mockReset();
  });

  it('starts with no session when storage is empty', () => {
    renderHarness();
    expect(screen.getByTestId('token')).toHaveTextContent('none');
    // phoneVerified defaults to TRUE when nothing is stored, matching AdminAuthContext. A missing
    // key means "we haven't heard from the backend", not "not verified" -- and ProtectedRoute
    // redirects to /verify-phone on this flag alone, before any round-trip, so treating absence
    // as false traps an already-verified user on that screen with no client-side way out.
    // Reachable without an upgrade: safeStorage no-ops silently on write failure, and persist()
    // writes its remaining storage keys (email/name/phoneVerified -- SEC-01 moved the token itself
    // out of this sequence) in order, so a quota failure partway can leave some written and
    // finora_phone_verified absent. PhoneVerificationFilter remains the real gate either way.
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('true');
    // Unlike phoneVerified, a missing key here must default to FALSE, not true: the whole point
    // of onboarding is that a genuinely new user (nothing ever stored) sees it. Defaulting true
    // would skip a real first-time user straight past the tour.
    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('false');
  });

  it('recovers an existing session on mount via a silent refresh against the HttpOnly cookie', async () => {
    vi.mocked(authApi.refresh).mockReset().mockResolvedValue({ token: 'access-token-1', refreshToken: 'refresh-token-1' });
    vi.mocked(userApi.get).mockResolvedValue({
      email: 'jane@example.com', fullName: 'Jane Doe', phoneVerified: true, onboardingCompleted: true,
    } as any);

    renderHarness();

    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
    expect(screen.getByTestId('email')).toHaveTextContent('jane@example.com');
    expect(screen.getByTestId('fullName')).toHaveTextContent('Jane Doe');
    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('true');
    expect(getAccessToken()).toBe('access-token-1');
  });

  // Privacy workstream 10: the account was suspended since this browser last had the page open, so
  // the silent refresh on load is refused with AUTH_018. Still signed out, but the sign-in page is
  // told why. An ordinary refusal leaves no reason behind.
  it('leaves the sign-in page a reason when the refresh on load is refused because the account is suspended', async () => {
    localStorage.setItem('finora_email', 'jane@example.com');
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue({
      response: { status: 403, data: { message: 'This account has been suspended. Contact support for assistance.', errorCode: 'AUTH_018' } },
    });

    renderHarness();

    await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
    expect(localStorage.getItem('finora_session_ended_reason'))
      .toBe('This account has been suspended. Sign in to see why and what you can do.');
    expect(screen.getByTestId('token')).toHaveTextContent('none');
    expect(localStorage.getItem('finora_email')).toBeNull();
  });

  it('leaves no reason when the refresh on load fails for an ordinary reason', async () => {
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue({
      response: { status: 401, data: { message: 'Refresh token expired', errorCode: 'AUTH_002' } },
    });

    renderHarness();

    // bootstrapping turns false in the same effect's `finally`, after its `catch` has run.
    await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
    expect(authApi.refresh).toHaveBeenCalled();
    expect(localStorage.getItem('finora_session_ended_reason')).toBeNull();
  });

  it('treats an explicitly stored false as unverified', () => {
    localStorage.setItem('finora_phone_verified', 'false');
    renderHarness();
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('false');
  });

  it('reads a stored onboardingCompleted=true back on mount', () => {
    localStorage.setItem('finora_onboarding_completed', 'true');
    renderHarness();
    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('true');
  });

  it('setOnboardingCompleted updates state and persists it', async () => {
    const user = userEvent.setup();
    renderHarness();
    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('false');

    await user.click(screen.getByRole('button', { name: 'Complete onboarding' }));

    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('true');
    expect(localStorage.getItem('finora_onboarding_completed')).toBe('true');
  });

  it('login() persists the full session to storage and updates context state', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.login).mockResolvedValue({ data: AUTH_RESPONSE } as any);
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
    expect(screen.getByTestId('email')).toHaveTextContent('jane@example.com');
    expect(screen.getByTestId('fullName')).toHaveTextContent('Jane Doe');
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('true');

    // The actual persistence contract other code depends on (api/client.ts's request interceptor
    // reads the in-memory accessToken via getAccessToken(), SEC-01; clearSessionAndRedirect()
    // clears the same in-memory token plus these same storage keys).
    expect(getAccessToken()).toBe('access-token-1');
    expect(localStorage.getItem('finora_email')).toBe('jane@example.com');
    expect(localStorage.getItem('finora_name')).toBe('Jane Doe');
    expect(localStorage.getItem('finora_phone_verified')).toBe('true');
    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('true');
    expect(localStorage.getItem('finora_onboarding_completed')).toBe('true');

    // BH-012. The refresh token is the durable credential -- good for up to the absolute session
    // cap, where the access token above is good for fifteen minutes. It arrives as an HttpOnly
    // cookie precisely so script cannot read it, and this used to write a second copy right here
    // where any XSS could, making the cookie decorative. Asserting its ABSENCE is the only form
    // of this test that fails if someone reinstates the convenience.
    expect(localStorage.getItem('finora_refresh_token')).toBeNull();
    // Not just that one key: the value must not have been persisted under ANY name, or the next
    // person to "helpfully" stash it somewhere else reopens the hole with this test still green.
    expect(Object.values(localStorage)).not.toContain('refresh-token-1');
  });

  // V286: the tab's capture (lib/signupAttribution.ts, written by main.tsx) rides along with the
  // registration and with a Google sign-in, since either may create the account. Read at call
  // time, so a capture written after mount still reaches the request.
  it('register() and loginWithGoogle() send the signup attribution this tab captured', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.register).mockResolvedValue({ data: { ...AUTH_RESPONSE, phoneVerified: false } } as any);
    vi.mocked(authApi.google).mockResolvedValue({ data: { ...AUTH_RESPONSE, phoneVerified: false } } as any);
    window.sessionStorage.setItem('finora:signup-attribution',
      JSON.stringify({ referrerHost: 'news.example.org', utmSource: 'news' }));
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(authApi.register).toHaveBeenCalled());
    expect(vi.mocked(authApi.register).mock.calls[0][5]).toEqual({ referrerHost: 'news.example.org', utmSource: 'news' });

    await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    await waitFor(() => expect(authApi.google).toHaveBeenCalled());
    expect(authApi.google).toHaveBeenCalledWith('fake-google-id-token', undefined,
      { referrerHost: 'news.example.org', utmSource: 'news' });
    window.sessionStorage.removeItem('finora:signup-attribution');
  });

  it('register() sends no attribution when this tab captured none', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.register).mockResolvedValue({ data: { ...AUTH_RESPONSE, phoneVerified: false } } as any);
    window.sessionStorage.removeItem('finora:signup-attribution');
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(authApi.register).toHaveBeenCalled());
    expect(vi.mocked(authApi.register).mock.calls[0][5]).toBeUndefined();
  });

  it('register() persists the session the same way login() does', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.register).mockResolvedValue({ data: { ...AUTH_RESPONSE, phoneVerified: false } } as any);
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Register' }));

    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('false');
    expect(localStorage.getItem('finora_phone_verified')).toBe('false');
  });

  it('loginWithGoogle() persists the session the same way login() does', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.google).mockResolvedValue({ data: { ...AUTH_RESPONSE, phoneVerified: false } } as any);
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));

    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('false');
    expect(authApi.google).toHaveBeenCalledWith('fake-google-id-token', undefined, undefined);
    expect(localStorage.getItem('finora_refresh_token')).toBeNull();
  });

  describe('referral prompt after a Google/Apple sign-up', () => {
    it('is pending after a Google sign-in that created the account with no code', async () => {
      const user = userEvent.setup();
      vi.mocked(authApi.google).mockResolvedValue({ data: { ...AUTH_RESPONSE, accountCreated: true } } as any);
      renderHarness();

      await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));

      await waitFor(() => expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('true'));
      expect(localStorage.getItem('finora_referral_prompt_for')).toBe('jane@example.com');
    });

    it('sends a code along (trimmed) and does not ask again', async () => {
      const user = userEvent.setup();
      vi.mocked(authApi.google).mockResolvedValue({ data: { ...AUTH_RESPONSE, accountCreated: true } } as any);
      renderHarness();

      await user.click(screen.getByRole('button', { name: 'Google with code' }));

      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
      expect(authApi.google).toHaveBeenCalledWith('fake-google-id-token', 'abcd1234', undefined);
      expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('false');
    });

    it('is never pending for a returning user', async () => {
      const user = userEvent.setup();
      vi.mocked(authApi.apple).mockResolvedValue({ data: { ...AUTH_RESPONSE, accountCreated: false } } as any);
      renderHarness();

      await user.click(screen.getByRole('button', { name: 'Sign in with Apple' }));

      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
      expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('false');
      expect(localStorage.getItem('finora_referral_prompt_for')).toBeNull();
    });

    it('dismissing clears it for good, and logout clears it too', async () => {
      const user = userEvent.setup();
      vi.mocked(authApi.apple).mockResolvedValue({ data: { ...AUTH_RESPONSE, accountCreated: true } } as any);
      vi.mocked(authApi.logout).mockResolvedValue({ message: 'ok' } as any);
      renderHarness();

      await user.click(screen.getByRole('button', { name: 'Sign in with Apple' }));
      await waitFor(() => expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('true'));
      await user.click(screen.getByRole('button', { name: 'Dismiss referral prompt' }));
      expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('false');
      expect(localStorage.getItem('finora_referral_prompt_for')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Sign in with Apple' }));
      await waitFor(() => expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('true'));
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('false');
      expect(localStorage.getItem('finora_referral_prompt_for')).toBeNull();
    });

    // A flag left by a session that ended without logout must not be shown to someone else.
    it('is not pending for a different account signing in on the same browser', async () => {
      const user = userEvent.setup();
      localStorage.setItem('finora_referral_prompt_for', 'someone-else@example.com');
      vi.mocked(authApi.google).mockResolvedValue({ data: { ...AUTH_RESPONSE, accountCreated: false } } as any);
      renderHarness();

      await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));

      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
      expect(screen.getByTestId('referralPromptPending')).toHaveTextContent('false');
    });
  });

  it('logout() clears the local session even when the best-effort server revoke call fails', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.login).mockResolvedValue({ data: AUTH_RESPONSE } as any);
    vi.mocked(authApi.logout).mockRejectedValue(new Error('network down'));
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));

    await user.click(screen.getByRole('button', { name: 'Log out' }));

    // logout() must never let a rejected authApi.logout() promise stop local state/storage from
    // clearing -- the whole point of it being "best-effort" (see AuthContext.tsx's own comment).
    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('none'));
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('false');
    expect(getAccessToken()).toBeNull();
    expect(localStorage.getItem('finora_email')).toBeNull();
    expect(localStorage.getItem('finora_name')).toBeNull();
    expect(localStorage.getItem('finora_phone_verified')).toBeNull();
    expect(screen.getByTestId('onboardingCompleted')).toHaveTextContent('false');
    expect(localStorage.getItem('finora_onboarding_completed')).toBeNull();
    // BH-012: no argument. The session to revoke is identified by the HttpOnly cookie the browser
    // attaches automatically, not by a token this app is able to read.
    expect(authApi.logout).toHaveBeenCalledWith();
  });

  // Gate 2a: today's "What stopped you?" answer belongs to the account that gave it.
  describe('which notifications were read', () => {
    const JANE = 'finora_read_notifications_jane@example.com';
    const OTHER_PERSON = 'finora_read_notifications_other@example.com';
    const READ = JSON.stringify(['Your Test Bank balance is low']);

    async function logIn() {
      const user = userEvent.setup();
      vi.mocked(authApi.login).mockResolvedValue({ data: AUTH_RESPONSE } as any);
      renderHarness();
      await user.click(screen.getByRole('button', { name: 'Log in' }));
      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
      return user;
    }

    it('are removed at sign-out, for every account this browser has kept them for', async () => {
      vi.mocked(authApi.logout).mockResolvedValue(undefined as any);
      const user = await logIn();
      localStorage.setItem(JANE, READ);
      localStorage.setItem(OTHER_PERSON, READ);
      localStorage.setItem('finora_theme', 'dark');

      await user.click(screen.getByRole('button', { name: 'Log out' }));

      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('none'));
      expect(localStorage.getItem(JANE)).toBeNull();
      expect(localStorage.getItem(OTHER_PERSON)).toBeNull();
      // A device preference, not something about the person: stays.
      expect(localStorage.getItem('finora_theme')).toBe('dark');
    });

    it('are kept for the person signing in, and removed for anyone before them', async () => {
      localStorage.setItem(JANE, READ);
      localStorage.setItem(OTHER_PERSON, READ);

      await logIn();

      expect(localStorage.getItem(JANE)).toBe(READ);
      expect(localStorage.getItem(OTHER_PERSON)).toBeNull();
    });

    it('are kept for the person whose session a page load restores, and removed for anyone else', async () => {
      localStorage.setItem(JANE, READ);
      localStorage.setItem(OTHER_PERSON, READ);
      vi.mocked(authApi.refresh).mockResolvedValue({ token: 'restored', refreshToken: 'unused' } as any);
      vi.mocked(userApi.get).mockResolvedValue(
        { email: 'jane@example.com', fullName: 'Jane Doe', phoneVerified: true, onboardingCompleted: true } as any);

      renderHarness();

      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('restored'));
      expect(localStorage.getItem(JANE)).toBe(READ);
      expect(localStorage.getItem(OTHER_PERSON)).toBeNull();
    });

    it('are removed on a page load when the session has ended', async () => {
      localStorage.setItem(JANE, READ);
      vi.mocked(authApi.refresh).mockRejectedValue({ response: { status: 401, data: { errorCode: 'AUTH_002' } } });

      renderHarness();

      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
      expect(localStorage.getItem(JANE)).toBeNull();
    });

    it.each([
      ['the server cannot be reached', new Error('Network Error')],
      ['the server has a fault', { response: { status: 503, data: {} } }],
    ])('are kept on a page load when %s, since the session may still be good', async (_why, failure) => {
      localStorage.setItem(JANE, READ);
      vi.mocked(authApi.refresh).mockRejectedValue(failure);

      renderHarness();

      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
      expect(localStorage.getItem(JANE)).toBe(READ);
    });
  });

  it('logout() forgets today\'s activation answer', async () => {
    markActivationAnsweredToday();
    const user = userEvent.setup();
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Log out' }));

    expect(activationAnsweredToday()).toBe(false);
  });

  it('logout() is a safe no-op call when there is no session to revoke', async () => {
    const user = userEvent.setup();
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Log out' }));

    expect(authApi.logout).not.toHaveBeenCalled();
    expect(screen.getByTestId('token')).toHaveTextContent('none');
  });

  /**
   * Bug 43. persist() (used by login/register/loginWithGoogle) dispatches this event specifically
   * so ThemeProvider -- which wraps AuthProvider and so can't consume useAuth() directly -- can
   * react to a session starting. logout() never dispatched the same event, so ThemeProvider had no
   * way to know a session had ENDED: the previous user's theme stayed active for whatever rendered
   * next (the login screen, or a different user's session on a shared device).
   */
  it('loginWithEmailOtpRequest() calls the request endpoint and returns devCode', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.otpEmailRequest).mockResolvedValue({ message: 'sent', devCode: '482913' });
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Request email OTP' }));

    await waitFor(() => expect(authApi.otpEmailRequest).toHaveBeenCalledWith('jane@example.com'));
    // No session yet -- request() only sends the code, it never signs the user in.
    expect(screen.getByTestId('token')).toHaveTextContent('none');
  });

  it('loginWithEmailOtpVerify() persists the session the same way login() does', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.otpEmailLogin).mockResolvedValue({ data: AUTH_RESPONSE } as any);
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Verify email OTP' }));

    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
    expect(authApi.otpEmailLogin).toHaveBeenCalledWith('jane@example.com', '482913');
    expect(localStorage.getItem('finora_email')).toBe('jane@example.com');
  });

  it('loginWithPhoneOtp() persists the session the same way login() does', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.otpPhoneLogin).mockResolvedValue({ data: { ...AUTH_RESPONSE, phoneVerified: true } } as any);
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Verify phone OTP' }));

    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));
    expect(authApi.otpPhoneLogin).toHaveBeenCalledWith('valid-firebase-token');
    expect(screen.getByTestId('phoneVerified')).toHaveTextContent('true');
  });

  it('logout() dispatches AUTH_CHANGED_EVENT so ThemeProvider can reset', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.login).mockResolvedValue({ data: AUTH_RESPONSE } as any);
    vi.mocked(authApi.logout).mockResolvedValue(undefined as any);
    renderHarness();

    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('access-token-1'));

    const listener = vi.fn();
    window.addEventListener(AUTH_CHANGED_EVENT, listener);
    try {
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      await waitFor(() => expect(screen.getByTestId('token')).toHaveTextContent('none'));
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(AUTH_CHANGED_EVENT, listener);
    }
  });

  describe('when the account changes', () => {
    const OTHER = { ...AUTH_RESPONSE, token: 'access-token-2', email: 'other@example.com', fullName: 'Other Person' };
    const PROFILE = { email: 'jane@example.com', fullName: 'Jane Doe', phoneVerified: true, onboardingCompleted: true };

    it.each(['refresh', 'profile'])('a sign-in wins over an earlier session still being restored (%s on its way)', async (late) => {
      const user = userEvent.setup();
      let answer: () => void = () => {};
      const refreshed = { token: 'restored-token', refreshToken: 'unused' };
      if (late === 'refresh') {
        vi.mocked(authApi.refresh).mockReturnValue(new Promise((r) => { answer = () => r(refreshed as any); }));
        vi.mocked(userApi.get).mockResolvedValue(PROFILE as any);
      } else {
        vi.mocked(authApi.refresh).mockResolvedValue(refreshed as any);
        vi.mocked(userApi.get).mockReturnValue(new Promise((r) => { answer = () => r(PROFILE as any); }));
      }
      vi.mocked(authApi.login).mockResolvedValue({ data: OTHER } as any);
      renderHarness();
      await waitFor(() => expect(late === 'refresh' ? authApi.refresh : userApi.get).toHaveBeenCalled());

      await user.click(screen.getByRole('button', { name: 'Log in' }));
      await waitFor(() => expect(screen.getByTestId('email')).toHaveTextContent('other@example.com'));
      answer();
      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));

      expect(screen.getByTestId('email')).toHaveTextContent('other@example.com');
      expect(screen.getByTestId('token')).toHaveTextContent('access-token-2');
      expect(getAccessToken()).toBe('access-token-2');
      expect(localStorage.getItem('finora_email')).toBe('other@example.com');
    });

    it('removes the last account\'s email when its session ran out while the site was closed', async () => {
      localStorage.setItem('finora_email', 'jane@example.com');
      localStorage.setItem('finora_referral_prompt_for', 'jane@example.com');
      vi.mocked(authApi.refresh).mockRejectedValue({ response: { status: 401, data: {} } });
      renderHarness();
      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
      expect(JSON.stringify({ ...localStorage })).not.toContain('jane@example.com');
    });

    it('keeps the stored values when the server could not be reached', async () => {
      localStorage.setItem('finora_email', 'jane@example.com');
      vi.mocked(authApi.refresh).mockRejectedValue(new Error('Network Error'));
      renderHarness();
      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
      expect(localStorage.getItem('finora_email')).toBe('jane@example.com');
    });

    it('keeps the new account\'s values when the old session turns out to be over', async () => {
      const user = userEvent.setup();
      let refuse: () => void = () => {};
      vi.mocked(authApi.refresh).mockReturnValue(new Promise((_, reject) => {
        refuse = () => reject({ response: { status: 401, data: {} } });
      }));
      vi.mocked(authApi.login).mockResolvedValue({ data: OTHER } as any);
      renderHarness();
      await waitFor(() => expect(authApi.refresh).toHaveBeenCalled());
      await user.click(screen.getByRole('button', { name: 'Log in' }));
      await waitFor(() => expect(screen.getByTestId('email')).toHaveTextContent('other@example.com'));
      refuse();
      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));
      expect(localStorage.getItem('finora_email')).toBe('other@example.com');
    });

    /** What a browser sends every other tab when one tab writes to shared storage. */
    function otherTabWrote(key: string, newValue: string | null) {
      window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    }

    async function signedInWithReloadSpy() {
      const user = userEvent.setup();
      vi.mocked(authApi.login).mockResolvedValue({ data: AUTH_RESPONSE } as any);
      const reload = vi.spyOn(window.location, 'reload');
      renderHarness();
      await user.click(screen.getByRole('button', { name: 'Log in' }));
      await waitFor(() => expect(screen.getByTestId('email')).toHaveTextContent('jane@example.com'));
      return reload;
    }

    it('reloads this tab when someone else signs in from another tab', async () => {
      const reload = await signedInWithReloadSpy();

      otherTabWrote('finora_email', 'other@example.com');

      expect(reload).toHaveBeenCalledTimes(1);
      expect(getAccessToken()).toBeNull();
    });

    it.each([
      ['the same person signing in again', 'finora_email', 'jane@example.com'],
      ['a tab ending its session', 'finora_email', null],
      ['another stored value', 'finora_name', 'Other Person'],
    ])('does not reload for %s', async (_what, key, value) => {
      const reload = await signedInWithReloadSpy();

      otherTabWrote(key, value);

      expect(reload).not.toHaveBeenCalled();
      expect(getAccessToken()).toBe('access-token-1');
    });

    it('does not reload a tab nobody is signed in on', async () => {
      const reload = vi.spyOn(window.location, 'reload');
      renderHarness();
      await waitFor(() => expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false'));

      otherTabWrote('finora_email', 'other@example.com');

      expect(reload).not.toHaveBeenCalled();
    });
  });

  // WebKit cancels a page's requests as soon as a reload is asked for, while the old page still runs.
  describe('when the page is left while the session is being restored', () => {
    const PROFILE = { email: 'jane@example.com', fullName: 'Jane Doe', phoneVerified: true, onboardingCompleted: true };
    const REFRESHED = { token: 'restored-token', refreshToken: 'unused' };
    const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    /** Mounts with one startup call unanswered; the returned function fails it. */
    async function restoring(call: 'refresh' | 'profile') {
      let fail: (reason: unknown) => void = () => {};
      const unanswered = new Promise<never>((_, reject) => { fail = reject; });
      if (call === 'refresh') {
        vi.mocked(authApi.refresh).mockReturnValueOnce(unanswered);
      } else {
        vi.mocked(authApi.refresh).mockResolvedValueOnce(REFRESHED as any);
        vi.mocked(userApi.get).mockReturnValueOnce(unanswered);
      }
      const view = renderHarness();
      await settle();
      expect(call === 'refresh' ? authApi.refresh : userApi.get).toHaveBeenCalledTimes(1);
      return { ...view, fail: async (reason: unknown) => { fail(reason); await settle(); } };
    }

    it.each(['refresh', 'profile'] as const)('a cut-off %s request is not taken as signed out', async (call) => {
      const { fail } = await restoring(call);
      window.dispatchEvent(new Event('beforeunload'));
      await fail(new Error('Network Error'));
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('true');
    });

    it('asks again when the page is still here, and restores the session', async () => {
      const { fail } = await restoring('refresh');
      window.dispatchEvent(new Event('beforeunload'));
      await fail(new Error('Network Error'));
      vi.mocked(authApi.refresh).mockResolvedValue(REFRESHED as any);
      vi.mocked(userApi.get).mockResolvedValue(PROFILE as any);
      await settle(3000);
      expect(screen.getByTestId('token')).toHaveTextContent('restored-token');
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false');
    });

    it('goes on waiting while a slow new page makes every request fail, then gives up', async () => {
      const { fail } = await restoring('refresh');
      window.dispatchEvent(new Event('beforeunload'));
      await fail(new Error('Network Error'));
      await settle(57_000);
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('true');
      await settle(3000);
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false');
      expect(screen.getByTestId('token')).toHaveTextContent('none');
    });

    it('is signed out when asking again gets a 401', async () => {
      const { fail } = await restoring('refresh');
      window.dispatchEvent(new Event('beforeunload'));
      await fail(new Error('Network Error'));
      vi.mocked(authApi.refresh).mockRejectedValue({ response: { status: 401, data: {} } });
      await settle(3000);
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false');
      expect(screen.getByTestId('token')).toHaveTextContent('none');
    });

    it('does not ask again once unmounted', async () => {
      const { fail, unmount } = await restoring('refresh');
      window.dispatchEvent(new Event('beforeunload'));
      await fail(new Error('Network Error'));
      unmount();
      await settle(10_000);
      expect(authApi.refresh).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a 401', { response: { status: 401, data: {} } }],
      ['a suspended account', { response: { status: 403, data: { errorCode: 'AUTH_018' } } }],
      ['a server fault', { response: { status: 500, data: {} } }],
    ])('%s still counts, even while the page is being left', async (_what, reason) => {
      const { fail } = await restoring('refresh');
      window.dispatchEvent(new Event('beforeunload'));
      await fail(reason);
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false');
    });

    it('being offline, with nobody leaving, is signed out at once as before', async () => {
      const { fail } = await restoring('refresh');
      await fail(new Error('Network Error'));
      expect(screen.getByTestId('bootstrapping')).toHaveTextContent('false');
    });
  });
});
