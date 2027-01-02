import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import VerifyPhone from './VerifyPhone';
import { useAuth } from '../context/AuthContext';
import { phoneApi, phoneChangeApi, userApi } from '../api/endpoints';
import { onEntry, type Entry } from '../lib/entryOpening';
import { sendPhoneVerificationCode, confirmPhoneVerificationCode, resumePhoneVerification } from '../lib/phoneAuth';
import { reportHandledError } from '../lib/monitoring';

vi.mock('../context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../api/endpoints', () => ({
  phoneApi: { verify: vi.fn() },
  phoneChangeApi: { start: vi.fn(), verifyOtp: vi.fn(), complete: vi.fn() },
  userApi: { get: vi.fn() },
}));

vi.mock('../lib/phoneAuth', () => ({
  sendPhoneVerificationCode: vi.fn(),
  confirmPhoneVerificationCode: vi.fn(),
  resetPhoneVerification: vi.fn(),
  resumePhoneVerification: vi.fn(),
  friendlySendError: vi.fn(() => 'Could not send a verification code right now. Please try again.'),
}));

vi.mock('../lib/monitoring', () => ({
  reportHandledError: vi.fn(),
}));

const FAKE_CONFIRMATION = { verificationId: 'ref-1', confirm: vi.fn() } as any;

function renderVerifyPhone(routerState?: { fromLogin?: boolean }) {
  vi.mocked(useAuth).mockReturnValue({
    token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified: false,
    onboardingCompleted: true,
    login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified: vi.fn(), setOnboardingCompleted: vi.fn(), logout: vi.fn(), referralPromptPending: false, dismissReferralPrompt: vi.fn(),
  });
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/verify-phone', state: routerState }]}>
      <Routes>
        <Route path="/verify-phone" element={<VerifyPhone />} />
      </Routes>
    </MemoryRouter>
  );
}

/** Runs a test on a clock it can move. Another code can only be asked for a minute after the last. */
async function onFakeClock(body: (user: ReturnType<typeof userEvent.setup>) => Promise<void>) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try { await body(userEvent.setup({ advanceTimers: vi.advanceTimersByTime })); } finally { vi.useRealTimers(); }
}
const waitAMinute = () => act(() => vi.advanceTimersByTimeAsync(60_000));

const SIX = '6-digit code';

describe('VerifyPhone', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(userApi.get).mockReset().mockResolvedValue({
      email: 'jane@example.com', fullName: 'Jane', lowBalanceThreshold: 2000, theme: 'system',
      timezone: 'Asia/Kolkata', phoneNumber: '+919876543705', phoneVerified: false,
      createdAt: '2026-01-01T00:00:00Z', passwordChangedAt: null, signInMethod: 'PASSWORD',
      onboardingCompleted: true, termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: true,
    });
    vi.mocked(sendPhoneVerificationCode).mockReset().mockResolvedValue(FAKE_CONFIRMATION);
    vi.mocked(confirmPhoneVerificationCode).mockReset().mockResolvedValue('fake-firebase-id-token');
    vi.mocked(phoneApi.verify).mockReset().mockResolvedValue({ message: 'Phone number verified.' });
    vi.mocked(phoneChangeApi.start).mockReset().mockResolvedValue({
      sessionId: 'change-session-1', maskedPhone: '+•••••••••888',
    });
    vi.mocked(phoneChangeApi.verifyOtp).mockReset().mockResolvedValue({ message: 'Verified.' });
    vi.mocked(phoneChangeApi.complete).mockReset().mockResolvedValue({
      message: 'Your phone number has been updated.', phoneNumber: '+919888888888',
    });
    // Bug fix (found while adding the new reportHandledError coverage below): nothing in this file
    // ever cleared this mock's call history, so a "not called" assertion in a later test would
    // have been contaminated by an earlier test's real call regardless of this test's own scenario.
    vi.mocked(reportHandledError).mockClear();
  });

  it('fetches the real phone number and triggers Firebase to send a code on mount', async () => {
    renderVerifyPhone();

    await waitFor(() => expect(userApi.get).toHaveBeenCalled());
    await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledWith('+919876543705', expect.any(String)));
    expect(await screen.findByText('+91 98765 43705')).toBeInTheDocument();
  });

  // Found in review: this route is `allowUnverified`, so ProtectedRoute lets an ALREADY-verified
  // user land on it -- e.g. welcome emails sent before 2027 link straight here, and re-opening one
  // (or a stale bookmark) after finishing verification some other way must not silently request a
  // brand-new OTP SMS nobody asked for.
  it('redirects to /app without requesting a new code when the user is already phone-verified', async () => {
    vi.mocked(useAuth).mockReturnValue({
      token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified: true,
      onboardingCompleted: true,
      login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified: vi.fn(), setOnboardingCompleted: vi.fn(), logout: vi.fn(), referralPromptPending: false, dismissReferralPrompt: vi.fn(),
    });
    render(
      <MemoryRouter initialEntries={['/verify-phone']}>
        <Routes>
          <Route path="/verify-phone" element={<VerifyPhone />} />
          <Route path="/app" element={<div>Dashboard</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
    expect(userApi.get).not.toHaveBeenCalled();
    expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it('checks nothing until a code was sent and has all six digits', async () => {
    const user = userEvent.setup();
    vi.mocked(sendPhoneVerificationCode).mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = renderVerifyPhone();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sending your code');
    expect(screen.getByLabelText('6-digit code')).toBeDisabled();
    unmount();

    renderVerifyPhone();
    await screen.findByText('Enter the code we sent you');
    await user.type(screen.getByLabelText('6-digit code'), '12345');
    expect(confirmPhoneVerificationCode).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('6-digit code'), '6');
    expect(confirmPhoneVerificationCode).toHaveBeenCalledTimes(1);
  });

  it('submits the confirmed code, verifies with the backend, and marks the phone verified', async () => {
    const user = userEvent.setup();
    const setPhoneVerified = vi.fn();
    vi.mocked(useAuth).mockReturnValue({
      token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified: false,
      onboardingCompleted: true,
      login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified, setOnboardingCompleted: vi.fn(), logout: vi.fn(), referralPromptPending: false, dismissReferralPrompt: vi.fn(),
    });
    render(
      <MemoryRouter initialEntries={['/verify-phone']}>
        <Routes><Route path="/verify-phone" element={<VerifyPhone />} /></Routes>
      </MemoryRouter>
    );
    await screen.findByText('+91 98765 43705');

    await user.type(screen.getByLabelText('6-digit code'), '123456');

    await waitFor(() => expect(confirmPhoneVerificationCode).toHaveBeenCalledWith(FAKE_CONFIRMATION, '123456'));
    await waitFor(() => expect(phoneApi.verify).toHaveBeenCalledWith('fake-firebase-id-token'));
    expect(setPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('shows an inline error and does not verify with the backend when Firebase rejects the code', async () => {
    vi.mocked(confirmPhoneVerificationCode).mockRejectedValue({ code: 'auth/invalid-verification-code' });
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');

    await user.type(screen.getByLabelText('6-digit code'), '000000');

    expect(await screen.findByText(/that code doesn't match/i)).toBeInTheDocument();
    expect(phoneApi.verify).not.toHaveBeenCalled();
    // Bug fix (found on review, same gap mobile's VerifyPhoneScreen just had): this catch never
    // reported to Sentry, unlike its sibling send-step handler -- every confirm-step Firebase
    // failure was invisible to monitoring.
    expect(reportHandledError).toHaveBeenCalledWith({ code: 'auth/invalid-verification-code' }, 'verify-phone-confirm-otp');
  });

  it('sends another code only after a minute, counted from the first one', () => onFakeClock(async (user) => {
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    expect(screen.getByRole('button', { name: 'Send a new code in 60s' })).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(58_000));
    expect(screen.getByRole('button', { name: /Send a new code in [12]s/ })).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(2_000));

    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /Send a new code in \d+s/ })).toBeDisabled();
    expect(screen.getByLabelText(SIX)).toHaveFocus();
  }));

  it('has a page of its own when no code could be sent, and can try again at once', async () => {
    vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce(new Error('network error'));
    const user = userEvent.setup();
    renderVerifyPhone();

    // Before anything has failed, the page says it is sending.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sending your code');
    expect(await screen.findByRole('heading', { level: 1, name: "We couldn't send the code" })).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not send a verification code/i);
    expect(screen.queryByLabelText(SIX)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Enter the code we sent you')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(SIX)).toHaveFocus());
  });

  it('makes someone wait after trying again fails too', async () => {
    vi.mocked(sendPhoneVerificationCode).mockRejectedValue(new Error('network error'));
    const user = userEvent.setup();
    renderVerifyPhone();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Try again in \d+s/ })).toBeDisabled();
  });

  it('offers a Log Out escape hatch when the initial send fails, and signs the user out on click', async () => {
    vi.mocked(sendPhoneVerificationCode).mockRejectedValue({ code: 'auth/invalid-app-credential' });
    const logout = vi.fn();
    vi.mocked(useAuth).mockReturnValue({
      token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified: false,
      onboardingCompleted: true,
      login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified: vi.fn(), setOnboardingCompleted: vi.fn(), logout, referralPromptPending: false, dismissReferralPrompt: vi.fn(),
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/verify-phone']}>
        <Routes><Route path="/verify-phone" element={<VerifyPhone />} /></Routes>
      </MemoryRouter>
    );

    await user.click(await screen.findByRole('button', { name: /^sign out$/i }));

    expect(logout).toHaveBeenCalled();
  });

  // An unverified account is sent back to this page from everywhere in the app, so without these a
  // number mistyped at sign-up was a dead end: the code goes to someone else's phone and is "sent".
  it('always offers Change number and Sign out, also when the code was sent', async () => {
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');

    expect(screen.getByRole('button', { name: /^change number$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^sign out$/i })).toBeInTheDocument();
  });

  it('has one main heading at every step, and moves focus to it when the step changes', async () => {
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    const headings = () => screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent);
    expect(headings()).toEqual(['Enter the code we sent you']);
    expect(screen.getByLabelText(SIX)).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /^change number$/i }));
    expect(headings()).toEqual(['Change your number']);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();

    await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
    await user.click(screen.getByRole('button', { name: /send code/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Enter the code we sent you' })).toBeInTheDocument();
    expect(screen.getByLabelText(SIX)).toHaveFocus();
    expect(headings()).toHaveLength(1);
  });

  it('lets the phone offer the code from the message, and announces a wrong one', async () => {
    vi.mocked(confirmPhoneVerificationCode).mockRejectedValue({ code: 'auth/invalid-verification-code' });
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    const code = screen.getByLabelText('6-digit code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');

    await user.type(code, '000000');
    expect(await screen.findByRole('alert')).toHaveTextContent(/that code doesn't match/i);
  });

  it('keeps the code fixed, and cannot send another, while it is being checked', async () => {
    vi.mocked(confirmPhoneVerificationCode).mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText('6-digit code'), '123456');

    expect(screen.getByLabelText('6-digit code')).toHaveAttribute('readonly');
    expect(screen.getByRole('status')).toHaveTextContent('Checking…');
    // Leaving now would bring the answer to something already left. Hidden by a class jsdom has no
    // stylesheet for.
    for (const name of ['Change number', 'Sign out']) expect(screen.getByRole('button', { name })).toHaveClass('invisible');
    expect(screen.getByRole('button', { name: /Send a new code/ }).parentElement).toHaveClass('invisible');
  });

  /** Firebase accepts a code once. When our own server then failed, trying again asked Firebase to
   *  check the used code, so a correct code was reported as expired. */
  it('trying again after a server failure reuses the accepted code instead of checking it twice', async () => {
    vi.mocked(phoneApi.verify).mockRejectedValueOnce(new Error('Network Error'));
    const setPhoneVerified = vi.fn();
    const user = userEvent.setup();
    renderVerifyPhone();
    vi.mocked(useAuth).mockReturnValue({ ...vi.mocked(useAuth)(), setPhoneVerified });
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(setPhoneVerified).toHaveBeenCalledWith(true));
    expect(confirmPhoneVerificationCode).toHaveBeenCalledTimes(1);
    expect(phoneApi.verify).toHaveBeenCalledTimes(2);
  });

  it('lets someone in whose first try worked but whose answer was lost', async () => {
    vi.mocked(phoneApi.verify)
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockRejectedValueOnce({ response: { data: { message: 'This code was already used.' } } });
    const setPhoneVerified = vi.fn();
    const user = userEvent.setup();
    renderVerifyPhone();
    vi.mocked(useAuth).mockReturnValue({ ...vi.mocked(useAuth)(), setPhoneVerified });
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await screen.findByRole('alert');
    vi.mocked(userApi.get).mockResolvedValue({ ...(await userApi.get()), phoneVerified: true });
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(setPhoneVerified).toHaveBeenCalledWith(true));
  });

  it('checks a new code with Firebase after a resend, not the one accepted before', () => onFakeClock(async (user) => {
    vi.mocked(phoneApi.verify).mockRejectedValueOnce(new Error('Network Error'));
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await screen.findByRole('alert');
    const secondMessage = { confirm: vi.fn() } as any;
    vi.mocked(sendPhoneVerificationCode).mockResolvedValue(secondMessage);
    await waitAMinute();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(screen.getByLabelText('6-digit code')).toHaveFocus());
    await user.type(screen.getByLabelText('6-digit code'), '654321');

    await waitFor(() => expect(confirmPhoneVerificationCode).toHaveBeenLastCalledWith(secondMessage, '654321'));
  }));

  it('still finishes with the accepted code after looking at Change number and going back', async () => {
    vi.mocked(phoneApi.verify).mockRejectedValueOnce(new Error('Network Error'));
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await screen.findByRole('alert');
    // A number the server refuses: no code is sent, so the accepted one still stands.
    vi.mocked(phoneChangeApi.start).mockRejectedValue({ response: { data: { message: 'An account with this mobile number already exists.' } } });
    await user.click(screen.getByRole('button', { name: /^change number$/i }));
    await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
    await user.click(screen.getByRole('button', { name: /send code/i }));
    await screen.findByText(/already exists/);
    await user.click(screen.getByRole('button', { name: /^back$/i }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(phoneApi.verify).toHaveBeenCalledTimes(2));
    expect(confirmPhoneVerificationCode).toHaveBeenCalledTimes(1);
  });

  it('shows the wrong-code error even after a resend that failed', () => onFakeClock(async (user) => {
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    vi.mocked(sendPhoneVerificationCode).mockRejectedValue({ code: 'auth/too-many-requests' });
    await waitAMinute();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not send/i);

    vi.mocked(confirmPhoneVerificationCode).mockRejectedValue({ code: 'auth/invalid-verification-code' });
    await user.type(screen.getByLabelText('6-digit code'), '000000');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/that code doesn't match/i));
  }));

  it('shows someone signing in again only the end of the number', async () => {
    renderVerifyPhone({ fromLogin: true });
    expect(await screen.findByText('+•••••••••705')).toBeInTheDocument();
    expect(screen.queryByText(/98765/)).not.toBeInTheDocument();
  });

  it('shows a new sign-up the whole number, to spot a typing mistake', async () => {
    renderVerifyPhone();
    expect(await screen.findByText('+91 98765 43705')).toBeInTheDocument();
  });

  /** Bug fix (review): a Google Sign-In account reaches this page with NO phone number on file
   *  at all (AuthService.createGoogleUserRecord leaves it null) -- unconditionally calling
   *  sendPhoneVerificationCode(null, ...) used to crash Firebase's own SDK with a raw
   *  TypeError, surfacing as a generic, unrecoverable-looking "Could not send a verification
   *  code" error with no real way forward. */
  describe('accounts with no phone number on file yet (Google Sign-In)', () => {
    beforeEach(() => {
      vi.mocked(userApi.get).mockReset().mockResolvedValue({
        email: 'jane@example.com', fullName: 'Jane', lowBalanceThreshold: 2000, theme: 'system',
        timezone: 'Asia/Kolkata', phoneNumber: null, phoneVerified: false,
        createdAt: '2026-01-01T00:00:00Z', passwordChangedAt: null, signInMethod: 'GOOGLE',
        onboardingCompleted: true, termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: true,
      });
    });

    it('routes straight to "Add your mobile number" on mount, without ever attempting to send a code', async () => {
      renderVerifyPhone();

      expect(await screen.findByText('Add your mobile number')).toBeInTheDocument();
      expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
    });

    it('offers no way back to the verify screen -- there is no working state to return to', async () => {
      renderVerifyPhone();
      await screen.findByText('Add your mobile number');

      expect(screen.queryByRole('button', { name: /^back$/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^sign out$/i })).toBeInTheDocument();
    });

    it('logs out on click, same as the ordinary send-failure escape hatch', async () => {
      const logout = vi.fn();
      vi.mocked(useAuth).mockReturnValue({
        token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified: false,
        onboardingCompleted: true,
        login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified: vi.fn(), setOnboardingCompleted: vi.fn(), logout, referralPromptPending: false, dismissReferralPrompt: vi.fn(),
      });
      const user = userEvent.setup();
      render(
        <MemoryRouter initialEntries={['/verify-phone']}>
          <Routes><Route path="/verify-phone" element={<VerifyPhone />} /></Routes>
        </MemoryRouter>
      );
      await screen.findByText('Add your mobile number');

      await user.click(screen.getByRole('button', { name: /^sign out$/i }));

      expect(logout).toHaveBeenCalled();
    });

    it('submitting a number from this form starts a session and sends a Firebase code, same as the ordinary Change Number flow', async () => {
      const user = userEvent.setup();
      renderVerifyPhone();
      await screen.findByText('Add your mobile number');

      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));

      await waitFor(() => expect(phoneChangeApi.start).toHaveBeenCalledWith('+919888888888'));
      await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledWith('+919888888888', expect.any(String)));
      expect(await screen.findByText('+91 98888 88888')).toBeInTheDocument();
    });

    it('changing a wrong number still shows the no-number state, not the ordinary Change Number one', async () => {
      const user = userEvent.setup();
      renderVerifyPhone();
      await screen.findByText('Add your mobile number');
      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));
      await screen.findByText('+91 98888 88888');

      await user.click(screen.getByRole('button', { name: 'Change number' }));

      expect(await screen.findByText('Add your mobile number')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^back$/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^sign out$/i })).toBeInTheDocument();
    });
  });

  describe('Change Number', () => {
    /** Gets to the "enter a new number" form. Does NOT render itself -- the caller
     *  renders first (via renderVerifyPhone() or its own render() call with custom mocks), since
     *  renderVerifyPhone() always installs its own fresh useAuth mock and would silently discard
     *  a caller's own setPhoneVerified/logout spy set up beforehand. */
    async function openChangeNumberForm(user: ReturnType<typeof userEvent.setup>) {
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Sending your code'));
      await user.click(screen.getByRole('button', { name: /^change number$|^use a different number$/i }));
    }

    it('can be reached after the code was sent, for a number mistyped at sign-up', async () => {
      const user = userEvent.setup();
      renderVerifyPhone();
      await screen.findByText('+91 98765 43705');
      await openChangeNumberForm(user);
      await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
      await user.click(screen.getByRole('button', { name: /send code/i }));

      expect(await screen.findByText('+91 98888 88888')).toBeInTheDocument();
      expect(phoneChangeApi.start).toHaveBeenCalledWith('+919888888888'); // synthetic-ok
    });

    /** Renders, asks for a code to a new number and types it in. */
    async function typeCodeForNewNumber(user: ReturnType<typeof userEvent.setup>, setPhoneVerified = vi.fn(), code = '654321') {
      renderVerifyPhone();
      vi.mocked(useAuth).mockReturnValue({ ...vi.mocked(useAuth)(), setPhoneVerified });
      await screen.findByText('+91 98765 43705');
      await openChangeNumberForm(user);
      await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
      await user.click(screen.getByRole('button', { name: /send code/i }));
      await screen.findByText('+91 98888 88888');
      await user.type(screen.getByLabelText('6-digit code'), code);
      return setPhoneVerified;
    }

    it('keeps the number fixed while the code is being sent', async () => {
      vi.mocked(phoneChangeApi.start).mockReturnValue(new Promise(() => {}));
      const user = userEvent.setup();
      renderVerifyPhone();
      await openChangeNumberForm(user);
      const field = screen.getByLabelText('Mobile number');
      await user.type(field, '9888888888'); // synthetic-ok
      await user.click(screen.getByRole('button', { name: /send code/i }));

      await user.click(field);
      await user.paste('9777777777'); // synthetic-ok
      expect(field).toHaveValue('9888888888'); // synthetic-ok
      expect(field).toHaveAttribute('readonly');
    });

    it('sends another code to the same number without typing it again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        vi.mocked(phoneChangeApi.start)
          .mockResolvedValueOnce({ sessionId: 'change-session-1', maskedPhone: '+•••••••••888' })
          .mockResolvedValueOnce({ sessionId: 'change-session-2', maskedPhone: '+•••••••••888' });
        await typeCodeForNewNumber(user, undefined, '65432');
        expect(screen.getByRole('button', { name: /Send a new code in \d+s/ })).toBeDisabled();
        await waitAMinute();

        await user.click(screen.getByRole('button', { name: 'Send a new code' }));
        await waitFor(() => expect(phoneChangeApi.start).toHaveBeenCalledTimes(2));
        expect(phoneChangeApi.start).toHaveBeenLastCalledWith('+919888888888'); // synthetic-ok
        await waitFor(() => expect(screen.getByLabelText('6-digit code')).toHaveFocus());
        expect(screen.getByLabelText('6-digit code')).toHaveValue('');

        await user.type(screen.getByLabelText('6-digit code'), '111111');
        await waitFor(() => expect(phoneChangeApi.complete).toHaveBeenCalledWith('change-session-2'));
      } finally {
        vi.useRealTimers();
      }
    });

    it('trying again after the last step failed finishes the change without a new code', async () => {
      vi.mocked(phoneChangeApi.complete).mockRejectedValueOnce(new Error('Network Error'));
      // What the server answers once the code has been accepted for this change.
      vi.mocked(phoneChangeApi.verifyOtp)
        .mockResolvedValueOnce({ message: 'Verified.' })
        .mockRejectedValue({ response: { data: { message: 'This step is already done or has expired. Please start again.' } } });
      const user = userEvent.setup();
      const setPhoneVerified = await typeCodeForNewNumber(user);
      await screen.findByRole('alert');
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(setPhoneVerified).toHaveBeenCalledWith(true));
      expect(confirmPhoneVerificationCode).toHaveBeenCalledTimes(1);
    });

    it('shows why the code was refused when trying again cannot finish the change either', async () => {
      const refusal = { response: { data: { message: "The verified phone number doesn't match." } } };
      vi.mocked(phoneChangeApi.verifyOtp).mockRejectedValue(refusal);
      vi.mocked(phoneChangeApi.complete).mockRejectedValue({ response: { data: { message: 'Verify the code first.' } } });
      const user = userEvent.setup();
      const setPhoneVerified = await typeCodeForNewNumber(user);
      await screen.findByRole('alert');
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(phoneChangeApi.complete).toHaveBeenCalled());
      expect(await screen.findByRole('alert')).toHaveTextContent("doesn't match");
      expect(setPhoneVerified).not.toHaveBeenCalled();
    });

    it('rejects an invalid number without submitting', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);

      await user.type(screen.getByLabelText('Mobile number'), '123');
      await user.click(screen.getByRole('button', { name: /send code/i }));

      expect(await screen.findByText(/enter a 10-digit mobile number starting with 6, 7, 8 or 9/i)).toBeInTheDocument();
      expect(phoneChangeApi.start).not.toHaveBeenCalled();
    });

    it('starts a session, sends a Firebase code to the new number, and shows the masked confirmation', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);

      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));

      await waitFor(() => expect(phoneChangeApi.start).toHaveBeenCalledWith('+919888888888'));
      await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledWith('+919888888888', expect.any(String)));
      expect(await screen.findByText('+91 98888 88888')).toBeInTheDocument();
    });

    it('disables Send code with a cooldown after a genuine Firebase send failure', async () => {
      vi.mocked(sendPhoneVerificationCode)
        .mockRejectedValueOnce({ code: 'auth/invalid-app-credential' }) // the initial page-load send
        .mockRejectedValueOnce({ code: 'auth/too-many-requests' }); // this test's own send attempt
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);

      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));

      const cooldownButton = await screen.findByRole('button', { name: /send code in \d+s/i });
      expect(cooldownButton).toBeDisabled();
    });

    /** A backend rejection (duplicate number, same-as-current) means the fix is editing the
     *  number just typed in -- not waiting out a timer before resubmitting the exact same one.
     *  Only a genuine Firebase-side send failure is the "don't hammer this" case the cooldown
     *  above exists for. */
    it('does not apply the cooldown after a backend rejection -- the user needs to edit the number, not wait', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      vi.mocked(phoneChangeApi.start).mockRejectedValue({
        response: { data: { message: 'An account with this mobile number already exists.' } },
      });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);

      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));

      await screen.findByText(/already exists/i);
      expect(screen.getByRole('button', { name: /^send code$/i })).toBeEnabled();
    });

    it('shows the backend rejection inline (e.g. a number already in use) without touching Firebase', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      vi.mocked(phoneChangeApi.start).mockRejectedValue({
        response: { data: { message: 'An account with this mobile number already exists.' } },
      });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);

      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));

      expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
      expect(sendPhoneVerificationCode).not.toHaveBeenCalledWith('+919888888888', expect.any(String));
    });

    it('confirming the code verifies, completes the change, and marks the phone verified', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      const setPhoneVerified = vi.fn();
      vi.mocked(useAuth).mockReturnValue({
        token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified: false,
        onboardingCompleted: true,
        login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified, setOnboardingCompleted: vi.fn(), logout: vi.fn(), referralPromptPending: false, dismissReferralPrompt: vi.fn(),
      });
      render(
        <MemoryRouter initialEntries={['/verify-phone']}>
          <Routes><Route path="/verify-phone" element={<VerifyPhone />} /></Routes>
        </MemoryRouter>
      );
      const user = userEvent.setup();
      await openChangeNumberForm(user);
      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));
      await screen.findByText('+91 98888 88888');

      await user.type(screen.getByLabelText('6-digit code'), '654321');

      await waitFor(() => expect(confirmPhoneVerificationCode).toHaveBeenCalledWith(FAKE_CONFIRMATION, '654321'));
      await waitFor(() => expect(phoneChangeApi.verifyOtp).toHaveBeenCalledWith('change-session-1', 'fake-firebase-id-token'));
      await waitFor(() => expect(phoneChangeApi.complete).toHaveBeenCalledWith('change-session-1'));
      await waitFor(() => expect(setPhoneVerified).toHaveBeenCalledWith(true));
    });

    it('shows an inline error and does not complete when Firebase rejects the confirmation code', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      vi.mocked(confirmPhoneVerificationCode).mockRejectedValue({ code: 'auth/invalid-verification-code' });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);
      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));
      await screen.findByText('+91 98888 88888');

      await user.type(screen.getByLabelText('6-digit code'), '000000');

      expect(await screen.findByText(/that code doesn't match/i)).toBeInTheDocument();
      expect(phoneChangeApi.complete).not.toHaveBeenCalled();
      // Same gap, same fix as the ordinary verify flow's identical assertion above.
      expect(reportHandledError).toHaveBeenCalledWith({ code: 'auth/invalid-verification-code' }, 'verify-phone-change-number-confirm-otp');
    });

    /** Proves the !err.response filter actually filters, not just that the positive case fires --
     *  same distinction handleStartPhoneChange's own cooldown test makes below for the send step. */
    it('does not report a backend rejection during confirm -- it already has its own server-side trail', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      vi.mocked(phoneChangeApi.verifyOtp).mockRejectedValue({
        response: { data: { message: 'This code has already been used.' } },
      });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);
      await user.type(screen.getByLabelText('Mobile number'), '9888888888');
      await user.click(screen.getByRole('button', { name: /send code/i }));
      await screen.findByText('+91 98888 88888');

      await user.type(screen.getByLabelText('6-digit code'), '654321');

      expect(await screen.findByText(/already been used/i)).toBeInTheDocument();
      // Not a blanket "never called" -- the mocked initial-mount send failure above legitimately
      // reports its own, unrelated verify-phone-send-otp call. Only the confirm-step context must
      // be absent.
      expect(reportHandledError).not.toHaveBeenCalledWith(expect.anything(), 'verify-phone-change-number-confirm-otp');
    });

    it('Back returns to the original verify screen without starting a session', async () => {
      vi.mocked(sendPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-app-credential' });
      renderVerifyPhone();
      const user = userEvent.setup();
      await openChangeNumberForm(user);

      await user.click(screen.getByRole('button', { name: /^back$/i }));

      expect(await screen.findByRole('heading', { name: "We couldn't send the code" })).toBeInTheDocument();
      expect(phoneChangeApi.start).not.toHaveBeenCalled();
    });
  });

  /** The number can be verified in the app, or in another tab, while this page is open. */
  describe('when the number was verified somewhere else meanwhile', () => {
    const account = {
      email: 'jane@example.com', fullName: 'Jane', lowBalanceThreshold: 2000, theme: 'system',
      timezone: 'Asia/Kolkata', phoneNumber: '+919876543705', phoneVerified: true, // synthetic-ok
      createdAt: '2026-01-01T00:00:00Z', passwordChangedAt: null, signInMethod: 'PASSWORD' as const,
      onboardingCompleted: true, termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: true,
    };

    function renderWithHome() {
      const setPhoneVerified = vi.fn();
      vi.mocked(useAuth).mockReturnValue({ token: 'tok', phoneVerified: false, setPhoneVerified, logout: vi.fn() } as unknown as ReturnType<typeof useAuth>);
      render(
        <MemoryRouter initialEntries={['/verify-phone']}>
          <Routes>
            <Route path="/verify-phone" element={<VerifyPhone />} />
            <Route path="/app" element={<div>Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      );
      return setPhoneVerified;
    }

    it('goes on to the app instead of sending another code', async () => {
      vi.mocked(userApi.get).mockResolvedValue(account);
      const setPhoneVerified = renderWithHome();

      expect(await screen.findByText('Dashboard')).toBeInTheDocument();
      expect(setPhoneVerified).toHaveBeenCalledWith(true);
      expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
    });

    it('goes on to the app when the server refuses the code for that reason', async () => {
      const setPhoneVerified = renderWithHome();
      const user = userEvent.setup();
      await screen.findByText('+91 98765 43705');
      vi.mocked(userApi.get).mockResolvedValue(account);
      vi.mocked(phoneApi.verify).mockRejectedValue({ response: { status: 400, data: { message: "doesn't match" } } });
      await user.type(screen.getByLabelText('6-digit code'), '123456');

      expect(await screen.findByText('Dashboard')).toBeInTheDocument();
      expect(setPhoneVerified).toHaveBeenCalledWith(true);
    });

    // The server asks an account with a verified number for its password, which this page has no
    // field for.
    it('goes on to the app when Change number is refused for wanting a password', async () => {
      const setPhoneVerified = renderWithHome();
      const user = userEvent.setup();
      await screen.findByText('+91 98765 43705');
      await user.click(screen.getByRole('button', { name: 'Change number' }));
      vi.mocked(userApi.get).mockResolvedValue(account);
      vi.mocked(phoneChangeApi.start).mockRejectedValue({
        response: { status: 403, data: { errorCode: 'AUTH_019', message: 'Enter your current password to change your phone number.' } },
      });
      await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
      await user.click(screen.getByRole('button', { name: 'Send code' }));

      expect(await screen.findByText('Dashboard')).toBeInTheDocument();
      expect(setPhoneVerified).toHaveBeenCalledWith(true);
    });
  });

  // Half an hour after signing in, the server answers a new number with "sign out and sign in again".
  it('has Sign out on the Change number step, beside the message that asks for it', async () => {
    renderVerifyPhone();
    const user = userEvent.setup();
    await screen.findByText('+91 98765 43705');
    await user.click(screen.getByRole('button', { name: 'Change number' }));
    vi.mocked(phoneChangeApi.start).mockRejectedValue({
      response: { status: 403, data: { errorCode: 'AUTH_019', message: 'For your security, sign out and sign in again, then set your phone number.' } },
    });
    await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
    await user.click(screen.getByRole('button', { name: 'Send code' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign out and sign in again/);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('says the connection failed rather than blaming the code', async () => {
    renderVerifyPhone();
    const user = userEvent.setup();
    await screen.findByText('+91 98765 43705');
    vi.mocked(phoneApi.verify).mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    await user.type(screen.getByLabelText('6-digit code'), '123456');

    expect(await screen.findByRole('alert')).toHaveTextContent(/Check your connection/);
  });

  describe('return-to after verification', () => {
    function renderWithRoutes(state: unknown, phoneVerified: boolean) {
      vi.mocked(useAuth).mockReturnValue({
        token: 'tok', bootstrapping: false, email: 'jane@example.com', fullName: 'Jane', phoneVerified,
        onboardingCompleted: true,
        login: vi.fn(), reactivate: vi.fn(), register: vi.fn(), loginWithGoogle: vi.fn(), loginWithApple: vi.fn(), loginWithEmailOtpRequest: vi.fn(), loginWithEmailOtpVerify: vi.fn(), loginWithPhoneOtp: vi.fn(), setPhoneVerified: vi.fn(), setOnboardingCompleted: vi.fn(), logout: vi.fn(), referralPromptPending: false, dismissReferralPrompt: vi.fn(),
      });
      render(
        <MemoryRouter initialEntries={[{ pathname: '/verify-phone', state }]}>
          <Routes>
            <Route path="/verify-phone" element={<VerifyPhone />} />
            <Route path="/app" element={<div>Dashboard</div>} />
            <Route path="/app/imports/:jobId" element={<div>Import detail</div>} />
          </Routes>
        </MemoryRouter>
      );
    }

    it('goes to the originally requested page after a successful verify', async () => {
      const user = userEvent.setup();
      renderWithRoutes({ fromLogin: true, from: '/app/imports/job-1' }, false);
      await screen.findByText('+•••••••••705');

      await user.type(screen.getByLabelText('6-digit code'), '123456');

      expect(await screen.findByText('Import detail')).toBeInTheDocument();
    });

    it('an already-verified user is sent to the requested page, not the dashboard', async () => {
      renderWithRoutes({ from: '/app/imports/job-1' }, true);

      expect(await screen.findByText('Import detail')).toBeInTheDocument();
    });

    it('ignores an invalid target and falls back to the dashboard', async () => {
      renderWithRoutes({ from: 'https://evil.example/app/imports/job-1' }, true);

      expect(await screen.findByText('Dashboard')).toBeInTheDocument();
    });
  });

  it('keeps a wrong code in view, and the next digit starts a new one', async () => {
    vi.mocked(confirmPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-verification-code' });
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    const code = screen.getByLabelText(SIX);
    await user.type(code, '000000');
    await screen.findByRole('alert');
    expect(code).toHaveValue('000000');
    expect(code).toBeInvalid();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

    await user.type(code, '1');
    expect(code).toHaveValue('1');
    expect(code).toBeValid();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.type(code, '23456');
    await waitFor(() => expect(confirmPhoneVerificationCode).toHaveBeenLastCalledWith(FAKE_CONFIRMATION, '123456'));
  });

  it('takes a code pasted with a space, once', async () => {
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.click(screen.getByLabelText(SIX));
    await user.paste('123 456');
    await waitFor(() => expect(phoneApi.verify).toHaveBeenCalledTimes(1));
    expect(confirmPhoneVerificationCode).toHaveBeenCalledWith(FAKE_CONFIRMATION, '123456');
  });

  it('offers a new code at once when this one has expired', async () => {
    vi.mocked(confirmPhoneVerificationCode).mockRejectedValue({ code: 'auth/code-expired' });
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText(SIX), '123456');
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/);
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
    expect(sessionStorage.getItem('finora_phone_code')).toBeNull();
  });

  it('says so when a check is slow', () => onFakeClock(async (user) => {
    vi.mocked(confirmPhoneVerificationCode).mockReturnValue(new Promise(() => {}));
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText(SIX), '123456');
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByRole('status')).toHaveTextContent('Still checking. Please keep this open.');
  }));

  it('can still try a full code after going to Change number and back', async () => {
    vi.mocked(confirmPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/network-request-failed' });
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.type(screen.getByLabelText(SIX), '123456');
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Change number' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(phoneApi.verify).toHaveBeenCalledTimes(1));
  });

  it('offers to sign in when the number is on another account', async () => {
    vi.mocked(phoneChangeApi.start).mockRejectedValue({
      response: { status: 409, data: { errorCode: 'AUTH_011', message: 'An account with this mobile number already exists.' } },
    });
    const user = userEvent.setup();
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705');
    await user.click(screen.getByRole('button', { name: 'Change number' }));
    await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.click(await screen.findByRole('button', { name: 'Sign in instead' }));
    expect(vi.mocked(useAuth)().logout).toHaveBeenCalled();
  });

  describe('opening the page again', () => {
    it('goes on with the code already sent instead of sending another', async () => {
      const resumed = { verificationId: 'ref-1', confirm: vi.fn() } as any;
      vi.mocked(resumePhoneVerification).mockReturnValue(resumed);
      const user = userEvent.setup();
      const first = renderVerifyPhone();
      await screen.findByText('Enter the code we sent you');
      first.unmount();

      renderVerifyPhone();
      await screen.findByText('Enter the code we sent you');
      expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(1);
      expect(resumePhoneVerification).toHaveBeenCalledWith('ref-1');
      // Still counted from when it was sent.
      expect(screen.getByRole('button', { name: /Send a new code in \d+s/ })).toBeDisabled();

      await user.type(screen.getByLabelText(SIX), '123456');
      await waitFor(() => expect(confirmPhoneVerificationCode).toHaveBeenCalledWith(resumed, '123456'));
      await waitFor(() => expect(sessionStorage.getItem('finora_phone_code')).toBeNull());
    });

    it('sends a new one after five minutes', () => onFakeClock(async () => {
      const first = renderVerifyPhone();
      await screen.findByText('Enter the code we sent you');
      first.unmount();
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      renderVerifyPhone();
      await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(2));
    }));

    describe('while waiting for the code to an added or changed number', () => {
      const own = (phoneNumber: string | null) => vi.mocked(userApi.get).mockResolvedValue({
        email: 'jane@example.com', fullName: 'Jane', lowBalanceThreshold: 2000, theme: 'system',
        timezone: 'Asia/Kolkata', phoneNumber, phoneVerified: false,
        createdAt: '2026-01-01T00:00:00Z', passwordChangedAt: null, signInMethod: 'GOOGLE',
        onboardingCompleted: true, termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: true,
      });
      const resumed = { verificationId: 'ref-1', confirm: vi.fn() } as any;

      async function addNumberThenReload(user: ReturnType<typeof userEvent.setup>) {
        vi.mocked(resumePhoneVerification).mockReset().mockReturnValue(resumed);
        const first = renderVerifyPhone();
        if (!screen.queryByLabelText('Mobile number')) {
          const change = await screen.findByText(/Add your mobile number|\+91 98765 43705/);
          if (change.tagName !== 'H1') await user.click(screen.getByRole('button', { name: 'Change number' }));
        }
        await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
        await user.click(screen.getByRole('button', { name: 'Send code' }));
        await screen.findByText('+91 98888 88888'); // synthetic-ok
        first.unmount();
        vi.mocked(sendPhoneVerificationCode).mockClear();
        renderVerifyPhone();
        await screen.findByText('Enter the code we sent you');
      }

      it('goes on with that code, for an account with no number yet', async () => {
        own(null);
        const user = userEvent.setup();
        await addNumberThenReload(user);
        expect(screen.getByText(/888$/)).toBeInTheDocument();
        await user.type(screen.getByLabelText(SIX), '123456');
        await waitFor(() => expect(confirmPhoneVerificationCode).toHaveBeenCalledWith(resumed, '123456'));
        await waitFor(() => expect(phoneChangeApi.complete).toHaveBeenCalledWith('change-session-1'));
        expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
        expect(phoneApi.verify).not.toHaveBeenCalled();
      });

      it('asks for the number again when another code is wanted', () => onFakeClock(async (user) => {
        own(null);
        await addNumberThenReload(user);
        await waitAMinute();
        await user.click(screen.getByRole('button', { name: 'Send a new code' }));
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Add your mobile number');
        expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
      }));

      it('does not text the old number, until the person goes back to it', async () => {
        own('+919876543705'); // synthetic-ok
        const user = userEvent.setup();
        await addNumberThenReload(user);
        expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Change number' }));
        await user.click(screen.getByRole('button', { name: 'Back' }));
        await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledWith('+919876543705', expect.any(String))); // synthetic-ok
        expect(await screen.findByText('+91 98765 43705')).toBeInTheDocument(); // synthetic-ok
      });
    });

    it('does not go on with a code already used', async () => {
      vi.mocked(phoneApi.verify).mockRejectedValue({ code: 'ERR_NETWORK' });
      const user = userEvent.setup();
      const first = renderVerifyPhone();
      await screen.findByText('Enter the code we sent you');
      await user.type(screen.getByLabelText(SIX), '123456');
      await screen.findByRole('alert');
      first.unmount();
      renderVerifyPhone();
      await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(2));
    });

    it('keeps nothing when someone signs out while the code is being sent', async () => {
      let sent = (_: any) => {};
      vi.mocked(sendPhoneVerificationCode).mockReturnValueOnce(new Promise((done) => { sent = done; }));
      const user = userEvent.setup();
      renderVerifyPhone();
      await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalled());
      await user.click(screen.getByRole('button', { name: 'Sign out' }));
      await act(async () => sent(FAKE_CONFIRMATION));
      expect(sessionStorage.getItem('finora_phone_code')).toBeNull();
    });
  });

  it.each(['the account number', 'a changed number'])('gives the page back when our server never answers, for %s', (which) => onFakeClock(async (user) => {
    vi.mocked(phoneApi.verify).mockReturnValueOnce(new Promise(() => {}));
    vi.mocked(phoneChangeApi.verifyOtp).mockReturnValueOnce(new Promise(() => {}));
    renderVerifyPhone();
    await screen.findByText('+91 98765 43705'); // synthetic-ok
    if (which === 'a changed number') {
      await user.click(screen.getByRole('button', { name: 'Change number' }));
      await user.type(screen.getByLabelText('Mobile number'), '9888888888'); // synthetic-ok
      await user.click(screen.getByRole('button', { name: 'Send code' }));
      await screen.findByText('+91 98888 88888'); // synthetic-ok
    }
    await user.type(screen.getByLabelText(SIX), '123456');
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.getByRole('alert')).toHaveTextContent(/still here/);
    const { setPhoneVerified } = vi.mocked(useAuth)();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(setPhoneVerified).toHaveBeenCalledWith(true));
    expect(confirmPhoneVerificationCode).toHaveBeenCalledTimes(1);
  }));

  describe('the way into the app', () => {
    const played: Entry[] = [];
    let stop = () => {};
    beforeEach(() => { played.length = 0; stop = onEntry((entry) => played.push(entry)); });
    afterEach(() => stop());

    async function typeTheCode(code = '123456') {
      await screen.findByText('Enter the code we sent you');
      await userEvent.setup().type(screen.getByLabelText(SIX), code);
    }

    it('starts only once our own server has said yes', async () => {
      let answer = (_: { message: string }) => {};
      vi.mocked(phoneApi.verify).mockReturnValue(new Promise((done) => { answer = done; }));
      renderVerifyPhone();
      await typeTheCode();
      await waitFor(() => expect(phoneApi.verify).toHaveBeenCalled());
      expect(played).toHaveLength(0);

      await act(async () => answer({ message: 'ok' }));
      expect(played).toEqual([expect.objectContaining({ digits: '123456', name: 'Jane', short: false })]);
      expect(played[0].boxes).toHaveLength(6);
      expect(screen.getByRole('status')).toHaveTextContent('Number verified');
      // The app opens when the page is covered, not before.
      const { setPhoneVerified } = vi.mocked(useAuth)();
      expect(setPhoneVerified).not.toHaveBeenCalled();
      act(() => played[0].go());
      expect(setPhoneVerified).toHaveBeenCalledWith(true);
    });

    it('is the quick one for someone coming back', async () => {
      renderVerifyPhone({ fromLogin: true });
      await typeTheCode();
      await waitFor(() => expect(played[0]).toMatchObject({ short: true }));
    });

    it('is the quick one after a wrong code', async () => {
      vi.mocked(confirmPhoneVerificationCode).mockRejectedValueOnce({ code: 'auth/invalid-verification-code' });
      renderVerifyPhone();
      await typeTheCode('000000');
      await screen.findByRole('alert');
      await typeTheCode();
      await waitFor(() => expect(played[0]).toMatchObject({ digits: '123456', short: true }));
    });
  });
});
