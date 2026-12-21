import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { phoneApi, phoneChangeApi, userApi } from '../api/endpoints';
import { useAdminAuth } from '../context/AdminAuthContext';
import { sendPhoneVerificationCode, confirmPhoneVerificationCode, resetPhoneVerification } from '../lib/phoneAuth';
import { maskPhone } from '../lib/maskPhone';
import type { ConfirmationResult } from 'firebase/auth';

const RECAPTCHA_CONTAINER_ID = 'verify-phone-recaptcha';

// An Indian mobile number without the +91, as the user app's VerifyPhone accepts it.
const PHONE_PATTERN = /^[6-9][0-9]{9}$/;

// Firebase's own error codes for the two cases worth a specific message rather than its generic
// one -- same as frontend/'s VerifyPhone.tsx.
function friendlyFirebaseError(err: any): string {
  switch (err?.code) {
    case 'auth/invalid-verification-code':
      return "That code doesn't match — check and try again.";
    case 'auth/code-expired':
      return 'This code has expired. Request a new one.';
    default:
      return 'Could not verify — try again.';
  }
}

/**
 * Reuses the exact same /phone/verify endpoint and Firebase Phone Authentication flow the
 * user-facing app (frontend/) already uses -- there is only one verification implementation,
 * this is just the admin portal's own screen for it. See
 * docs/adr/0001-administrator-verification-strategy.md: the fix here is presenting this existing
 * capability, not building a parallel one or exempting administrators from it.
 *
 * Reached from Login.tsx when login() resolves to phoneVerified === false, and from the app-level
 * redirect for anyone who lands elsewhere mid-verification. The token from login() is still
 * valid the whole time this page is in play -- AdminAuthContext no longer clears the session just
 * because verification is still pending.
 *
 * An admin added from the Admins page has no number at all. For them this page first asks for
 * one, then runs the phone-change flow (start, Firebase code, verify-otp, complete) -- the same
 * backend flow the user app uses for an account with no number, which also marks it verified.
 */
export default function VerifyPhone() {
  const navigate = useNavigate();
  const { completePhoneVerification, logout } = useAdminAuth();
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  // Set when the account has no number yet: the page asks for one first.
  const [numberMissing, setNumberMissing] = useState(false);
  const [newLocalNumber, setNewLocalNumber] = useState('');
  const [changeSessionId, setChangeSessionId] = useState<string | null>(null);
  const startedRef = useRef(false);

  async function startVerification() {
    setSending(true);
    setError(null);
    setOtp('');
    try {
      // The account's real phone number is fetched fresh here (this page is only ever reached
      // authenticated) and handed straight to Firebase, which sends the code itself -- this
      // backend never does. Covers both an admin-created account (no OTP auto-sent before this
      // page existed) and a returning admin whose phone still isn't verified.
      const settings = await userApi.get();
      if (!settings.phoneNumber) {
        setNumberMissing(true);
        return;
      }
      setPhoneNumber(settings.phoneNumber);
      const result = await sendPhoneVerificationCode(settings.phoneNumber, RECAPTCHA_CONTAINER_ID);
      setConfirmation(result);
    } catch {
      setError('Could not send a verification code right now.');
    } finally {
      setSending(false);
    }
  }

  /** No number on the account yet: open a phone-change session for the typed number, then have
   *  Firebase send the code to it. Also what Resend does in this mode. */
  async function startNewNumber(e?: FormEvent) {
    e?.preventDefault();
    if (!PHONE_PATTERN.test(newLocalNumber)) {
      setError('Enter a 10-digit Indian mobile number.');
      return;
    }
    const requestedNumber = `+91${newLocalNumber}`;
    setSending(true);
    setError(null);
    setOtp('');
    try {
      const start = await phoneChangeApi.start(requestedNumber);
      setChangeSessionId(start.sessionId);
      setPhoneNumber(requestedNumber);
      const result = await sendPhoneVerificationCode(requestedNumber, RECAPTCHA_CONTAINER_ID);
      setConfirmation(result);
    } catch (err: any) {
      setConfirmation(null);
      setError(err?.response?.data?.message ?? 'Could not send a verification code right now.');
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void startVerification();
    return () => resetPhoneVerification();
  }, []);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (!confirmation) return;
    setError(null);
    setLoading(true);
    try {
      const idToken = await confirmPhoneVerificationCode(confirmation, otp);
      if (changeSessionId) {
        await phoneChangeApi.verifyOtp(changeSessionId, idToken);
        await phoneChangeApi.complete(changeSessionId);
      } else {
        await phoneApi.verify(idToken);
      }
      await completePhoneVerification();
      void navigate('/');
    } catch (err: any) {
      setError(err?.response?.data?.message ?? err?.message ?? friendlyFirebaseError(err));
    } finally {
      setLoading(false);
    }
  }

  const askingForNumber = numberMissing && !confirmation;

  return (
    <div className="min-h-screen bg-bg flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 justify-center mb-8">
          {/* to-[#15171C] rather than to-primary-dark: primary-dark flips to light paper in dark
              mode, which would fade this badge's rose-to-dark gradient into a rose-to-pale one --
              pinning the dark end keeps the white icon readable in both themes. */}
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-rose-400 to-[#15171C] flex items-center justify-center">
            <ShieldAlert size={18} className="text-white" strokeWidth={2.5} />
          </div>
          <span className="font-extrabold tracking-wide text-xl text-ink">FYNORA ADMIN</span>
        </div>

        <div className="bg-card border border-border rounded-xl2 shadow-soft p-6">
          <div className="flex items-center gap-2 mb-2">
            <ShieldCheck size={20} className="text-primary" />
            <h1 className="text-lg font-bold text-ink">{askingForNumber ? 'Add your phone' : 'Verify your phone'}</h1>
          </div>

          {askingForNumber ? (
            <p className="text-sm text-muted mb-6">
              This admin account has no mobile number yet. Enter yours and we'll send a 6-digit code
              to it.
            </p>
          ) : (
            <p className="text-sm text-muted mb-6">
              Your credentials checked out, but this account still needs phone verification before
              it can open the admin portal. Enter the 6-digit code sent to{' '}
              {phoneNumber ? maskPhone(phoneNumber) : 'your mobile number'}.
            </p>
          )}

          {error && <p role="alert" className="text-sm text-danger bg-danger-bg rounded-lg px-3.5 py-2.5 mb-4">{error}</p>}

          {askingForNumber ? (
            <form onSubmit={startNewNumber} className="space-y-4">
              <div>
                <label htmlFor="verify-phone-new-number" className="block text-sm font-medium text-ink mb-1.5">Mobile number</label>
                <div className="flex items-stretch gap-2">
                  <span className="bg-bg border border-border rounded-lg px-3 flex items-center text-sm text-muted">+91</span>
                  <input
                    id="verify-phone-new-number"
                    value={newLocalNumber}
                    onChange={(e) => setNewLocalNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    required
                    autoFocus
                    inputMode="numeric"
                    autoComplete="tel-national"
                    placeholder="10-digit mobile number"
                    className="flex-1 bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={sending || newLocalNumber.length !== 10}
                className="w-full bg-primary hover:bg-primary-dark text-on-primary font-semibold rounded-lg py-2.5 text-sm disabled:opacity-50"
              >
                {sending ? 'Sending…' : 'Send code'}
              </button>
            </form>
          ) : (
            <>
              <form onSubmit={handleVerify} className="space-y-4">
                <div>
                  {/* Bug fix: this label was an unassociated sibling of the input, not linked via
                      htmlFor/id -- a real axe "label" violation, same class fixed on Login.tsx. */}
                  <label htmlFor="verify-phone-otp" className="block text-sm font-medium text-ink mb-1.5">Verification code</label>
                  <input
                    id="verify-phone-otp"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                    autoFocus
                    inputMode="numeric"
                    placeholder="123456"
                    disabled={!confirmation}
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-center text-lg tracking-[0.5em] font-mono focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || !confirmation || otp.length !== 6}
                  className="w-full bg-primary hover:bg-primary-dark text-on-primary font-semibold rounded-lg py-2.5 text-sm disabled:opacity-50"
                >
                  {loading ? 'Verifying…' : 'Verify'}
                </button>
              </form>

              <button
                onClick={() => void (changeSessionId ? startNewNumber() : startVerification())}
                disabled={sending}
                className="w-full mt-3 text-xs text-primary font-medium text-center"
              >
                {sending ? 'Sending…' : "Didn't get a code? Resend"}
              </button>
              {changeSessionId && (
                <button
                  onClick={() => {
                    setConfirmation(null);
                    setChangeSessionId(null);
                    setOtp('');
                    setError(null);
                  }}
                  className="w-full mt-2 text-xs text-muted text-center"
                >
                  Use a different number
                </button>
              )}
            </>
          )}
        </div>

        <button onClick={logout} className="w-full text-center text-xs text-muted mt-6">
          Not you? Sign out
        </button>

        {/* Anchor for Firebase's invisible reCAPTCHA -- never visibly rendered, but must exist in
            the DOM before sendPhoneVerificationCode() runs. */}
        <div id={RECAPTCHA_CONTAINER_ID} />
      </div>
    </div>
  );
}
