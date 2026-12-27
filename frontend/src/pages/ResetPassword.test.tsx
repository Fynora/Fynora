import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import ResetPassword from './ResetPassword';
import { authApi } from '../api/endpoints';
import { sendPhoneVerificationCode, confirmPhoneVerificationCode } from '../lib/phoneAuth';
import { slowClock } from '../test/slowClock';

vi.mock('../api/endpoints', () => ({
  authApi: { verifyResetPasswordPhone: vi.fn(), resetPassword: vi.fn() },
}));

vi.mock('../lib/phoneAuth', () => ({
  sendPhoneVerificationCode: vi.fn(),
  confirmPhoneVerificationCode: vi.fn(),
  resetPhoneVerification: vi.fn(),
  friendlySendError: () => 'Could not send the code. Please try again.',
}));

const FAKE_CONFIRMATION = { confirm: vi.fn() } as any;

// Invented, fake sequential digits -- same convention used throughout this app's test fixtures
// (e.g. Register.test.tsx, ChangePasswordModal.test.tsx). Declared once so the hygiene marker
// sits in one place rather than on every line that mentions it.
const LOCAL_PHONE = '9876543210'; // synthetic-ok: invented test number
const FULL_PHONE = `+91${LOCAL_PHONE}`;

function AuthStub() {
  const location = useLocation();
  const state = location.state as { identifier?: string; banner?: string; skipToPassword?: boolean } | null;
  return (
    <div>
      <p>Auth page</p>
      <p>identifier={state?.identifier ?? 'none'}</p>
      <p>banner={state?.banner ?? 'none'}</p>
      <p>skipToPassword={String(state?.skipToPassword ?? false)}</p>
    </div>
  );
}

function renderPage(token: string | null = 'reset-token-abc') {
  const path = token ? `/reset-password?token=${token}` : '/reset-password';
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/auth" element={<AuthStub />} />
        <Route path="/terms" element={<p>Terms page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

async function confirmPhoneStep(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/mobile number/i), LOCAL_PHONE);
  await user.click(screen.getByRole('button', { name: /continue/i }));
  await screen.findByLabelText(/verification code/i);
}

describe('ResetPassword', () => {
  slowClock();

  beforeEach(() => {
    vi.mocked(authApi.verifyResetPasswordPhone).mockReset().mockResolvedValue({ message: 'Phone number confirmed.' });
    vi.mocked(authApi.resetPassword).mockReset().mockResolvedValue({ message: 'Password updated.' });
    vi.mocked(sendPhoneVerificationCode).mockReset().mockResolvedValue(FAKE_CONFIRMATION);
    vi.mocked(confirmPhoneVerificationCode).mockReset().mockResolvedValue('fake-firebase-id-token');
  });

  it('shows an error and no phone form when the link has no token', () => {
    renderPage(null);

    expect(screen.getByText(/this link is incomplete/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/mobile number/i)).not.toBeInTheDocument();
  });

  it('starts on the phone-number step, not an auto-sent code', () => {
    renderPage();

    expect(screen.getByText('Confirm your mobile number')).toBeInTheDocument();
    expect(screen.queryByLabelText(/verification code/i)).not.toBeInTheDocument();
    expect(authApi.verifyResetPasswordPhone).not.toHaveBeenCalled();
  });

  it('keeps Continue disabled until a valid 10-digit number is typed', async () => {
    renderPage();
    const user = userEvent.setup();

    expect(screen.getByRole('button', { name: /continue/i })).toBeDisabled();
    await user.type(screen.getByLabelText(/mobile number/i), '12345');
    expect(screen.getByRole('button', { name: /continue/i })).toBeDisabled();
  });

  /**
   * BH-015 fix's core behavior: the typed number, not anything the backend hands back, is what
   * gets sent to Firebase -- this is the whole point of the fix, so it's the single most
   * important assertion in this file.
   */
  it('sends the user-typed number (not a backend-revealed one) to both the backend verify call and Firebase', async () => {
    renderPage();
    const user = userEvent.setup();

    await confirmPhoneStep(user);

    expect(authApi.verifyResetPasswordPhone).toHaveBeenCalledWith('reset-token-abc', FULL_PHONE);
    expect(sendPhoneVerificationCode).toHaveBeenCalledWith(FULL_PHONE, 'reset-password-recaptcha');
  });

  it('shows a server error and stays on the phone step when the typed number does not match the account', async () => {
    vi.mocked(authApi.verifyResetPasswordPhone).mockRejectedValue({
      response: { data: { message: "That doesn't match the phone number on this account." } },
    });
    renderPage();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/mobile number/i), LOCAL_PHONE);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(screen.getByText("That doesn't match the phone number on this account.")).toBeInTheDocument());
    expect(screen.queryByLabelText(/verification code/i)).not.toBeInTheDocument();
    expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it('advances to the OTP + new-password step once the phone number is confirmed', async () => {
    renderPage();
    const user = userEvent.setup();

    await confirmPhoneStep(user);

    expect(screen.getByText('Set a new password')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`enter the 6-digit code sent to \\${FULL_PHONE}`, 'i'))).toBeInTheDocument();
  });

  it('resends the code via Firebase directly, without re-verifying the phone number with the backend', async () => {
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);
    vi.mocked(authApi.verifyResetPasswordPhone).mockClear();
    vi.mocked(sendPhoneVerificationCode).mockClear();

    await user.click(screen.getByRole('button', { name: /resend code/i }));

    expect(authApi.verifyResetPasswordPhone).not.toHaveBeenCalled();
    expect(sendPhoneVerificationCode).toHaveBeenCalledWith(FULL_PHONE, 'reset-password-recaptcha');
  });

  // Otherwise a click on "Resend code" while handleSubmit() is still in flight clears otp/
  // confirmation and starts a fresh send -- and if the ORIGINAL submit then succeeds (it already
  // captured the old, still-valid otp/confirmation as plain arguments before any of this raced),
  // setDone(true) replaces the OTP form the user is now looking at with "Password updated", then
  // navigates away 2 seconds later -- yanking the screen out from under a resend the user is still
  // waiting on.
  it('disables "Resend code" while the reset submission is in flight', async () => {
    let resolveReset!: (v: { message: string }) => void;
    vi.mocked(authApi.resetPassword).mockReset().mockReturnValue(
      new Promise((resolve) => { resolveReset = resolve; }) as never
    );
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);

    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'BrandNewPass1!');
    await user.type(screen.getByLabelText(/confirm new password/i), 'BrandNewPass1!');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    expect(screen.getByRole('button', { name: /resend code/i })).toBeDisabled();

    resolveReset({ message: 'Password updated.' });
    await waitFor(() => expect(screen.getByText('Password updated')).toBeInTheDocument());
  });

  it('completes the reset end to end: phone confirm, OTP, new password', async () => {
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);

    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'BrandNewPass1!');
    await user.type(screen.getByLabelText(/confirm new password/i), 'BrandNewPass1!');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    await waitFor(() => expect(screen.getByText('Password updated')).toBeInTheDocument());
    expect(confirmPhoneVerificationCode).toHaveBeenCalledWith(FAKE_CONFIRMATION, '654321');
    expect(authApi.resetPassword).toHaveBeenCalledWith('reset-token-abc', 'fake-firebase-id-token', 'BrandNewPass1!');
  });

  /**
   * D-26 unified entry (2026-08-24): this used to navigate to /login with just a success banner.
   * Now targets /auth's password step directly -- but WITHOUT an identifier, unlike AuthEntry's
   * other deep-link callers. ResetPasswordResponse (backend) only ever carries a message, never
   * the account's email, so there's genuinely nothing here to prefill with; skipping straight to
   * the password step still saves the identify() round trip even though the field itself starts
   * blank.
   */
  it('navigates to /auth\'s password step (skipToPassword, banner, no identifier) after a successful reset', async () => {
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);

    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'BrandNewPass1!');
    await user.type(screen.getByLabelText(/confirm new password/i), 'BrandNewPass1!');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    await waitFor(() => expect(screen.getByText('Auth page')).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByText('identifier=none')).toBeInTheDocument();
    expect(screen.getByText('banner=Password reset successfully. Please sign in using your new password.')).toBeInTheDocument();
    expect(screen.getByText('skipToPassword=true')).toBeInTheDocument();
  });

  /**
   * The server can refuse the new password after the phone code was accepted (too common, or the
   * same as the current one). Firebase takes a code once, so the second try must send the proof
   * it already has rather than check the code again.
   */
  it('lets someone choose another password after the server refuses the first, without checking the code twice', async () => {
    const refusal = 'That password is one of the most commonly used, so it is easy to guess. Choose a different one.';
    vi.mocked(authApi.resetPassword).mockReset()
      .mockRejectedValueOnce({ response: { data: { message: refusal } } })
      .mockResolvedValue({ message: 'Password updated.' });
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);

    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'password123');
    await user.type(screen.getByLabelText(/confirm new password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /update password/i }));
    await waitFor(() => expect(screen.getByText(refusal)).toBeInTheDocument());

    await user.clear(screen.getByLabelText(/^new password$/i));
    await user.type(screen.getByLabelText(/^new password$/i), 'kettle#Orbit42river');
    await user.clear(screen.getByLabelText(/confirm new password/i));
    await user.type(screen.getByLabelText(/confirm new password/i), 'kettle#Orbit42river');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    await waitFor(() => expect(screen.getByText('Password updated')).toBeInTheDocument());
    expect(confirmPhoneVerificationCode).toHaveBeenCalledTimes(1);
    expect(authApi.resetPassword).toHaveBeenLastCalledWith('reset-token-abc', 'fake-firebase-id-token', 'kettle#Orbit42river');
  });

  it('checks the new code after a resend, not the proof of the old one', async () => {
    vi.mocked(authApi.resetPassword).mockReset()
      .mockRejectedValueOnce({ response: { data: { message: 'Refused.' } } })
      .mockResolvedValue({ message: 'Password updated.' });
    vi.mocked(confirmPhoneVerificationCode).mockReset()
      .mockResolvedValueOnce('first-id-token')
      .mockResolvedValueOnce('second-id-token');
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);

    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'kettle#Orbit42river');
    await user.type(screen.getByLabelText(/confirm new password/i), 'kettle#Orbit42river');
    await user.click(screen.getByRole('button', { name: /update password/i }));
    await waitFor(() => expect(screen.getByText('Refused.')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /resend code/i }));
    await waitFor(() => expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(2));
    // The code field is switched off until the page has drawn the result of the resend, which is
    // later than the moment the mock records the call. Typing before then is dropped.
    await waitFor(() => expect(screen.getByLabelText(/verification code/i)).toBeEnabled());
    await user.type(screen.getByLabelText(/verification code/i), '112233');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    await waitFor(() => expect(screen.getByText('Password updated')).toBeInTheDocument());
    expect(authApi.resetPassword).toHaveBeenLastCalledWith('reset-token-abc', 'second-id-token', 'kettle#Orbit42river');
  });

  it('offers a way on when the link is incomplete', () => {
    renderPage(null);

    expect(screen.getByRole('heading', { level: 1, name: 'This link is incomplete' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/auth');
  });

  it('moves focus to the heading of each new step, and never on a page load', async () => {
    renderPage();
    const user = userEvent.setup();
    expect(document.body).toHaveFocus();

    await confirmPhoneStep(user);
    expect(screen.getByRole('heading', { level: 1, name: 'Set a new password' })).toHaveFocus();

    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'BrandNewPass1!');
    await user.type(screen.getByLabelText(/confirm new password/i), 'BrandNewPass1!');
    await user.click(screen.getByRole('button', { name: /update password/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Password updated' })).toHaveFocus();
  });

  it('reads a pasted number with its country code as the same number', async () => {
    renderPage();
    const user = userEvent.setup();

    await user.click(screen.getByLabelText(/mobile number/i));
    await user.paste('+91 98765 43210'); // synthetic-ok: LOCAL_PHONE with its country code
    expect(screen.getByLabelText(/mobile number/i)).toHaveValue(LOCAL_PHONE);
  });

  it('keeps the number fixed while it is being checked, so the code text and a resend match it', async () => {
    let finish!: (v: { message: string }) => void;
    vi.mocked(authApi.verifyResetPasswordPhone).mockReturnValue(new Promise((resolve) => { finish = resolve; }) as never);
    renderPage();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/mobile number/i), LOCAL_PHONE);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.type(screen.getByLabelText(/mobile number/i), '{Backspace}');
    expect(screen.getByLabelText(/mobile number/i)).toHaveValue(LOCAL_PHONE);
    finish({ message: 'Phone number confirmed.' });
    await screen.findByLabelText(/verification code/i);
  });

  it('says a code could not be sent, and stops saying it is being sent', async () => {
    vi.mocked(sendPhoneVerificationCode).mockRejectedValue(new Error('refused'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the code. Please try again.');
    expect(screen.queryByText(/sending a verification code/i)).not.toBeInTheDocument();
    vi.mocked(console.error).mockRestore();
  });

  it('does not pull someone back to sign-in after they have left the page', async () => {
    renderPage();
    const user = userEvent.setup();
    await confirmPhoneStep(user);
    await user.type(screen.getByLabelText(/verification code/i), '654321');
    await user.type(screen.getByLabelText(/^new password$/i), 'BrandNewPass1!');
    await user.type(screen.getByLabelText(/confirm new password/i), 'BrandNewPass1!');
    await user.click(screen.getByRole('button', { name: /update password/i }));
    await screen.findByText('Password updated');

    await user.click(screen.getByRole('link', { name: 'Terms' }));
    expect(screen.getByText('Terms page')).toBeInTheDocument();
    await new Promise((resolve) => { setTimeout(resolve, 2200); });
    expect(screen.getByText('Terms page')).toBeInTheDocument();
  });

  it('has exactly one reCAPTCHA anchor in the DOM, unaffected by the phone-to-OTP step transition', async () => {
    const { container } = renderPage();
    const user = userEvent.setup();

    expect(container.querySelectorAll('#reset-password-recaptcha')).toHaveLength(1);

    await confirmPhoneStep(user);

    expect(container.querySelectorAll('#reset-password-recaptcha')).toHaveLength(1);
  });
});
