import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AdminAuthProvider, useAdminAuth, AdminAccessError } from './AdminAuthContext';
import { authApi, meApi } from '../api/endpoints';
import { getAdminToken, setAdminToken } from '../api/client';
import { PasskeyCancelled, signInWithPasskey } from '../lib/passkeys';

vi.mock('../api/endpoints', () => ({
  authApi: { login: vi.fn(), refresh: vi.fn(), verifyMfa: vi.fn() },
  meApi: { access: vi.fn() },
}));
vi.mock('../lib/passkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/passkeys')>()),
  signInWithPasskey: vi.fn(),
}));

function wrapper({ children }: { children: ReactNode }) {
  return <AdminAuthProvider>{children}</AdminAuthProvider>;
}

describe('AdminAuthContext.login', () => {
  beforeEach(() => {
    localStorage.clear();
    // SEC-01: the access token is a module-level variable now (client.ts), not storage.
    setAdminToken(null);
    vi.mocked(authApi.login).mockReset();
    vi.mocked(meApi.access).mockReset();
    // AdminAuthProvider now attempts a silent refresh on every mount (SEC-01 bootstrap, recovering
    // a session from the HttpOnly cookie after a reload) -- rejecting by default here models "no
    // cookie, not logged in," the state every test below already assumes before it calls login()
    // itself. The one test that cares about a successful bootstrap overrides this explicitly.
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue(new Error('no session'));
  });

  it('signs in successfully and populates permissions when the account has admin access', async () => {
    vi.mocked(authApi.login).mockResolvedValue({
      token: 'tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: true,
    });
    vi.mocked(meApi.access).mockResolvedValue({ roles: ['SUPER_ADMIN'], permissions: ['USER_VIEW', 'AUDIT_VIEW'] });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await act(() => result.current.login('amy@example.com', 'password'));

    expect(result.current.token).toBe('tok');
    expect(result.current.permissions).toEqual(['USER_VIEW', 'AUDIT_VIEW']);
  });

  /**
   * Bug fix (superseding an older version of this test that asserted the opposite): a
   * freshly-created admin account (e.g. from /setup) is phone-unverified by default. login()
   * used to always call loadAccess() next, which hit /users/me/access -- not excluded from
   * PhoneVerificationFilter -- and got a 403, at which point the old code cleared the session
   * entirely. That meant the token needed to actually call /phone/send-otp and /phone/verify-otp
   * on VerifyPhone.tsx was already gone by the time anything could redirect there, leaving no way
   * to ever complete verification. login() now checks response.phoneVerified directly (the info
   * was already on the response, just previously ignored -- see ADR-0001) and skips loadAccess()
   * entirely in this case: the token and account info are kept, login() resolves to `false`
   * (not a rejection) so Login.tsx can route to /verify-phone with a still-valid session, and
   * meApi.access() is never called until completePhoneVerification() does so afterward.
   */
  it('keeps the token and resolves to false when the account is not yet phone-verified', async () => {
    vi.mocked(authApi.login).mockResolvedValue({
      token: 'tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: false,
    });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    const resolvedTo = await act(() => result.current.login('amy@example.com', 'password'));

    expect(resolvedTo).toBe(false);
    expect(result.current.token).toBe('tok');
    expect(getAdminToken()).toBe('tok');
    expect(result.current.phoneVerified).toBe(false);
    expect(meApi.access).not.toHaveBeenCalled();
  });

  it('clears the session on any other loadAccess failure too, not just phone verification', async () => {
    vi.mocked(authApi.login).mockResolvedValue({
      token: 'tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: true,
    });
    vi.mocked(meApi.access).mockRejectedValue({ response: { data: { message: 'Server error' } } });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await expect(act(() => result.current.login('amy@example.com', 'password'))).rejects.toThrow();

    expect(result.current.token).toBeNull();
  });

  // Admin MFA UI (SEC-03): errorCode/details are threaded through onto the thrown
  // AdminAccessError -- without this, Login.tsx would have no way to tell "MFA required" apart
  // from any other login failure, or reach the mfaChallengeToken to start that step.
  it('surfaces errorCode and details on AUTH_MFA_REQUIRED as an AdminAccessError', async () => {
    vi.mocked(authApi.login).mockRejectedValue({
      response: { data: { message: 'MFA required.', errorCode: 'AUTH_008', details: { mfaChallengeToken: 'chal-abc' } } },
    });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    let caught: unknown;
    await act(async () => {
      try {
        await result.current.login('amy@example.com', 'password');
      } catch (err) {
        caught = err;
      }
    });

    expect(caught).toBeInstanceOf(AdminAccessError);
    expect((caught as AdminAccessError).code).toBe('AUTH_008');
    expect((caught as AdminAccessError).details).toEqual({ mfaChallengeToken: 'chal-abc' });
  });

  it('clears the session when the account has no admin-relevant permissions at all', async () => {
    vi.mocked(authApi.login).mockResolvedValue({
      token: 'tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: true,
    });
    vi.mocked(meApi.access).mockResolvedValue({ roles: ['USER'], permissions: ['REPORT_VIEW'] });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await expect(act(() => result.current.login('amy@example.com', 'password')))
      .rejects.toThrow(/doesn.t have any admin permissions/);

    expect(result.current.token).toBeNull();
  });
});

describe('AdminAuthContext.completeMfaChallenge', () => {
  beforeEach(() => {
    localStorage.clear();
    setAdminToken(null);
    vi.mocked(authApi.verifyMfa).mockReset();
    vi.mocked(meApi.access).mockReset();
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue(new Error('no session'));
  });

  // Same applySuccessfulAuth() path login() uses -- these three tests mirror login()'s own
  // three success/branch/failure cases above, just reached via the MFA-challenge step instead of
  // a password. If these two ever diverge, an MFA sign-in and a password sign-in stop being
  // equivalent, which completeMfaLogin()'s identical AuthResponse shape (backend) says they should be.
  it('signs in successfully and populates permissions once the challenge is verified', async () => {
    vi.mocked(authApi.verifyMfa).mockResolvedValue({
      token: 'tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: true,
    });
    vi.mocked(meApi.access).mockResolvedValue({ roles: ['SUPER_ADMIN'], permissions: ['USER_VIEW'] });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    const resolvedTo = await act(() => result.current.completeMfaChallenge('chal-123', '123456'));

    expect(resolvedTo).toBe(true);
    expect(authApi.verifyMfa).toHaveBeenCalledWith('chal-123', '123456');
    expect(result.current.token).toBe('tok');
    expect(result.current.permissions).toEqual(['USER_VIEW']);
  });

  it('resolves to false and skips loadAccess() when the account is not yet phone-verified', async () => {
    vi.mocked(authApi.verifyMfa).mockResolvedValue({
      token: 'tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: false,
    });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    const resolvedTo = await act(() => result.current.completeMfaChallenge('chal-123', '123456'));

    expect(resolvedTo).toBe(false);
    expect(result.current.token).toBe('tok');
    expect(meApi.access).not.toHaveBeenCalled();
  });

  it('throws a friendly AdminAccessError on a wrong or expired code', async () => {
    vi.mocked(authApi.verifyMfa).mockRejectedValue({
      response: { data: { message: "That code didn't work. Check your authenticator app and try again." } },
    });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await expect(act(() => result.current.completeMfaChallenge('chal-123', '000000')))
      .rejects.toThrow(/that code didn't work/i);
    expect(result.current.token).toBeNull();
  });
});

describe('AdminAuthContext SEC-01 bootstrap', () => {
  beforeEach(() => {
    localStorage.clear();
    setAdminToken(null);
    vi.mocked(authApi.login).mockReset();
    vi.mocked(meApi.access).mockReset();
    vi.mocked(authApi.refresh).mockReset();
  });

  /**
   * SEC-01 (docs/quality/bug-reports/2026-08-19-security-review-findings.md): the access token no
   * longer survives a reload (in-memory only, see client.ts), but the HttpOnly refresh cookie
   * does. A returning, already-logged-in admin must be recovered on mount via a silent refresh,
   * not bounced to the login screen just because `token` starts null now.
   */
  it('recovers an existing session on mount via a silent refresh against the HttpOnly cookie', async () => {
    vi.mocked(authApi.refresh).mockResolvedValue({ token: 'recovered-tok', refreshToken: 'refresh' });
    vi.mocked(meApi.access).mockResolvedValue({ roles: ['SUPER_ADMIN'], permissions: ['USER_VIEW'] });

    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.token).toBe('recovered-tok');
    expect(result.current.permissions).toEqual(['USER_VIEW']);
    expect(getAdminToken()).toBe('recovered-tok');
  });

  it('ends up logged out, not stuck loading, when there is no cookie to recover from', async () => {
    vi.mocked(authApi.refresh).mockRejectedValue(new Error('no session'));

    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.token).toBeNull();
    expect(meApi.access).not.toHaveBeenCalled();
  });
});

describe('AdminAuthContext when the account changes', () => {
  const SIGNED_IN = { token: 'tok-a', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: true };
  const OTHER = { ...SIGNED_IN, token: 'tok-b', email: 'other@example.com', fullName: 'Other Admin' };
  const ACCESS = { roles: ['SUPPORT'], permissions: ['AUDIT_VIEW'] };

  beforeEach(() => {
    localStorage.clear();
    setAdminToken(null);
    vi.mocked(authApi.login).mockReset();
    vi.mocked(meApi.access).mockReset().mockResolvedValue(ACCESS);
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue(new Error('no session'));
  });

  it('a sign-in wins over an earlier session whose refresh is still on its way', async () => {
    let answer: () => void = () => {};
    vi.mocked(authApi.refresh).mockReturnValue(new Promise((r) => { answer = () => r({ token: 'older-tok', refreshToken: 'x' }); }));
    vi.mocked(authApi.login).mockResolvedValue(OTHER);
    const { result } = renderHook(() => useAdminAuth(), { wrapper });
    await waitFor(() => expect(authApi.refresh).toHaveBeenCalled());

    await act(async () => { await result.current.login('other@example.com', 'password'); });
    await act(async () => { answer(); await new Promise((r) => setTimeout(r, 0)); });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.token).toBe('tok-b');
    expect(getAdminToken()).toBe('tok-b');
  });

  it.each(['answered', 'refused'])("an earlier session's permission check does not touch the next one when %s late", async (how) => {
    let answer: (value: typeof ACCESS) => void = () => {};
    let refuse: (reason: unknown) => void = () => {};
    vi.mocked(authApi.refresh).mockResolvedValue({ token: 'older-tok', refreshToken: 'x' });
    vi.mocked(meApi.access)
      .mockReturnValueOnce(new Promise((resolve, reject) => { answer = resolve; refuse = reject; }))
      .mockResolvedValue(ACCESS);
    vi.mocked(authApi.login).mockResolvedValue(OTHER);
    const { result } = renderHook(() => useAdminAuth(), { wrapper });
    await waitFor(() => expect(meApi.access).toHaveBeenCalledTimes(1));

    await act(async () => { await result.current.login('other@example.com', 'password'); });
    await act(async () => {
      if (how === 'answered') answer({ roles: ['SUPER_ADMIN'], permissions: ['USER_VIEW', 'AUDIT_VIEW'] });
      else refuse({ response: { status: 401, data: { message: 'Unauthorized' } } });
      await new Promise((r) => setTimeout(r, 0));
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.token).toBe('tok-b');
    expect(getAdminToken()).toBe('tok-b');
    expect(result.current.email).toBe('other@example.com');
    expect(result.current.permissions).toEqual(['AUDIT_VIEW']);
  });

  /** What a browser sends every other tab when one tab writes to shared storage. jsdom's location
   *  cannot be spied on, so a stand-in takes its place for the length of the test. */
  async function otherTabWrote(key: string, newValue: string | null, signedIn = true) {
    const reload = vi.fn();
    const real = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...real, reload } });
    try {
      vi.mocked(authApi.login).mockResolvedValue(SIGNED_IN);
      const { result } = renderHook(() => useAdminAuth(), { wrapper });
      await waitFor(() => expect(result.current.loading).toBe(false));
      if (signedIn) await act(async () => { await result.current.login('amy@example.com', 'password'); });
      window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: real });
    }
    return reload;
  }

  it('reloads this tab when someone else signs in from another tab', async () => {
    expect(await otherTabWrote('finora_admin_email', 'other@example.com')).toHaveBeenCalledTimes(1);
    expect(getAdminToken()).toBeNull();
  });

  it.each([
    ['the same admin signing in again', 'finora_admin_email', 'amy@example.com'],
    ['a tab signing out', 'finora_admin_email', null],
    ['another stored value', 'finora_admin_name', 'Other Admin'],
  ])('does not reload for %s', async (_what, key, value) => {
    expect(await otherTabWrote(key, value)).not.toHaveBeenCalled();
    expect(getAdminToken()).toBe('tok-a');
  });

  it('does not reload a tab nobody is signed in on', async () => {
    expect(await otherTabWrote('finora_admin_email', 'other@example.com', false)).not.toHaveBeenCalled();
  });
});

describe('AdminAuthContext.loginWithPasskey', () => {
  beforeEach(() => {
    localStorage.clear();
    setAdminToken(null);
    vi.mocked(signInWithPasskey).mockReset();
    vi.mocked(meApi.access).mockReset();
    vi.mocked(authApi.refresh).mockReset().mockRejectedValue(new Error('no session'));
  });

  it('applies the session exactly as a password sign-in does', async () => {
    vi.mocked(signInWithPasskey).mockResolvedValue({
      token: 'pk-tok', refreshToken: 'refresh', email: 'amy@example.com', fullName: 'Amy Admin', phoneVerified: true,
    });
    vi.mocked(meApi.access).mockResolvedValue({ roles: ['SUPER_ADMIN'], permissions: ['USER_VIEW'] });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    const resolvedTo = await act(() => result.current.loginWithPasskey());

    expect(resolvedTo).toBe(true);
    expect(result.current.token).toBe('pk-tok');
    expect(getAdminToken()).toBe('pk-tok');
    expect(result.current.permissions).toEqual(['USER_VIEW']);
  });

  it('passes a closed passkey prompt on as PasskeyCancelled and stays signed out', async () => {
    vi.mocked(signInWithPasskey).mockRejectedValue(new PasskeyCancelled());
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await expect(act(() => result.current.loginWithPasskey())).rejects.toBeInstanceOf(PasskeyCancelled);
    expect(result.current.token).toBeNull();
  });

  it("turns a refusal into an AdminAccessError carrying the server's message", async () => {
    vi.mocked(signInWithPasskey).mockRejectedValue({ response: { data: { message: 'This account no longer exists.' } } });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    const failure = act(() => result.current.loginWithPasskey());
    await expect(failure).rejects.toBeInstanceOf(AdminAccessError);
    await expect(failure).rejects.toThrow('This account no longer exists.');
    expect(result.current.token).toBeNull();
    await waitFor(() => expect(getAdminToken()).toBeNull());
  });

  it('says the server was not reached, not that the passkey failed, when there is no response', async () => {
    vi.mocked(signInWithPasskey).mockRejectedValue(new Error('Network Error'));
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await expect(act(() => result.current.loginWithPasskey())).rejects.toThrow("Couldn't reach Fynora");
  });

  it('blames our side, not the passkey, for a 5xx with no message (a proxy 502)', async () => {
    vi.mocked(signInWithPasskey).mockRejectedValue({ response: { status: 502, data: '' } });
    const { result } = renderHook(() => useAdminAuth(), { wrapper });

    await expect(act(() => result.current.loginWithPasskey())).rejects.toThrow('Something went wrong on our side');
  });
});

// WebKit cancels a page's requests as soon as a reload is asked for, while the old page still runs.
describe('AdminAuthContext when the page is left while the session is being restored', () => {
  const NO_ANSWER = new Error('Network Error');
  const REFRESHED = { token: 'recovered-tok', refreshToken: 'refresh' };
  const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    localStorage.clear();
    setAdminToken(null);
    vi.mocked(authApi.refresh).mockReset();
    vi.mocked(meApi.access).mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); });

  /** Mounts, and fails one startup call with `reason`, the page being left meanwhile unless told not. */
  async function startupFails(call: 'refresh' | 'access', reason: unknown, leaving = true) {
    const fail = async () => {
      if (leaving) window.dispatchEvent(new Event('beforeunload'));
      throw reason;
    };
    if (call === 'refresh') vi.mocked(authApi.refresh).mockImplementationOnce(fail);
    else {
      vi.mocked(authApi.refresh).mockResolvedValueOnce(REFRESHED);
      vi.mocked(meApi.access).mockImplementationOnce(fail);
    }
    localStorage.setItem('finora_admin_email', 'amy@example.com');
    const view = renderHook(() => useAdminAuth(), { wrapper });
    await settle();
    return view;
  }

  it.each(['refresh', 'access'] as const)('a cut-off %s request does not sign out, and is asked again', async (call) => {
    const { result } = await startupFails(call, NO_ANSWER);
    expect(result.current.loading).toBe(true);
    expect(localStorage.getItem('finora_admin_email')).toBe('amy@example.com');

    vi.mocked(authApi.refresh).mockResolvedValue(REFRESHED);
    vi.mocked(meApi.access).mockResolvedValue({ roles: ['SUPER_ADMIN'], permissions: ['USER_VIEW'] });
    await settle(3000);
    expect(result.current.loading).toBe(false);
    expect(result.current.token).toBe('recovered-tok');
    expect(result.current.permissions).toEqual(['USER_VIEW']);
  });

  it.each(['refresh', 'access'] as const)('is fully signed out when it gives up after a cut-off %s request', async (call) => {
    const { result } = await startupFails(call, NO_ANSWER);
    vi.mocked(authApi.refresh).mockRejectedValue(NO_ANSWER);
    await settle(60_000);
    expect(result.current.loading).toBe(false);
    expect(result.current.token).toBeNull();
    expect(getAdminToken()).toBeNull();
  });

  it.each([
    ['a 401 while leaving', { response: { status: 401, data: {} } }, true],
    ['a server fault while leaving', { response: { status: 500, data: {} } }, true],
    ['no answer with nobody leaving', NO_ANSWER, false],
  ])('%s counts at once, as before', async (_what, reason, leaving) => {
    for (const call of ['refresh', 'access'] as const) {
      const { result, unmount } = await startupFails(call, reason, leaving);
      expect(result.current.loading).toBe(false);
      expect(result.current.token).toBeNull();
      unmount();
    }
  });
});
