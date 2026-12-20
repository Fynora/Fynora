import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { phoneApi, phoneChangeApi, userApi } from '../api/endpoints';
import { AUTH_REAUTH_REQUIRED } from '../api/errorCodes';
import { useAuth } from '../context/AuthContext';
import {
  sendPhoneVerificationCode,
  confirmPhoneVerificationCode,
  resetPhoneVerification,
  friendlySendError,
} from '../lib/phoneAuth';
import { friendlyCodeError } from '../lib/phoneCodeError';
import { reportHandledError } from '../lib/monitoring';
import { maskPhone } from '../lib/maskPhone';
import { PHONE_PATTERN, sanitizeLocalPhoneNumber, sanitizePastedPhoneNumber } from '../lib/localPhoneNumber';
import { returnToFromState } from '../lib/returnTo';
import { useRestoreFocus } from '../lib/useRestoreFocus';
import { AuthShell } from './auth-entry/AuthShell';
import { useFocusOnChange } from './auth-entry/useFocusOnChange';
import type { ConfirmationResult } from 'firebase/auth';

const RECAPTCHA_CONTAINER_ID = 'verify-phone-recaptcha';

// Purely a client-side courtesy against accidental double-clicks -- Firebase's own
// auth/too-many-requests is the real rate limit, this just avoids racking those up needlessly.
const RESEND_COOLDOWN_SECONDS = 30;

const HEADING = 'font-display text-2xl font-bold text-ink mb-1 focus:outline-none';
const PRIMARY = 'w-full bg-primary hover:bg-primary-dark active:scale-[0.98] transition-transform text-on-primary rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50';
const CODE_FIELD = 'bg-card text-ink w-full border border-border rounded-lg px-3 py-2.5 mb-4 text-center text-lg tracking-[0.5em] font-mono focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50';
const TEXT_BUTTON = 'text-primary font-medium disabled:text-muted disabled:cursor-not-allowed';

/** Under every step that asks for a number or a code sent to it. */
const NUMBER_USE_NOTE = (
  <p className="text-xs text-muted mt-6 text-center">
    We use this number for sign-in codes and account security, never for marketing.
  </p>
);

export default function VerifyPhone() {
  useDocumentTitle('Verify your mobile number — Fynora');
  const navigate = useNavigate();
  const location = useLocation();
  // Distinguishes a RETURNING user who still hasn't verified (Login.tsx's own navigate call sets
  // this) from a brand-new registration landing here for the first time (Register.tsx's own
  // identical navigate call never does) -- greeting a fresh signup with "Welcome back" would be
  // backwards.
  const fromLogin = Boolean((location.state as { fromLogin?: boolean } | null)?.fromLogin);
  // Where to go once verified: the /app page the user originally asked for (forwarded here by
  // AuthEntry or ProtectedRoute, validated in lib/returnTo.ts), else the dashboard.
  const afterVerifiedPath = returnToFromState(location.state) ?? '/app';
  const { phoneVerified, setPhoneVerified, logout } = useAuth();
  const [otp, setOtp] = useState('');
  // Kept as two separate states rather than one -- a failed *send* (Firebase down, bad config,
  // quota) means the user has no code at all and can only try again, change the number or sign
  // out; a failed *verify* (mistyped/expired code) means a code did arrive and the fix is retyping.
  const [sendError, setSendError] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const startedRef = useRef(false);

  // The "Change Number" detour: for a user whose account phone number is wrong or unreachable
  // (mistyped at sign-up, or a lost SIM), with no other self-service way to fix it. A separate
  // mode on this same page rather than a new route -- the surrounding page stays
  // put, only the form content changes, and there's no reason to lose the original session
  // (confirmation/phoneNumber above) if the user backs out.
  const [mode, setMode] = useState<'verify' | 'enterNewNumber' | 'confirmNewNumber'>('verify');
  // Distinguishes "this account has no phone number at all yet" (a Google Sign-In account -- see
  // AuthService.createGoogleUserRecord's own doc comment, phoneNumber is left null there) from the
  // ordinary "the number on file is wrong/unreachable" case the Change Number detour was built
  // for. Same form either way (PhoneChangeService.start() now accepts both, see its own doc
  // comment), but the copy and the presence of a "Back" control need to differ: there is no
  // working `verify` state to go back to when there was never a number to verify in the first
  // place.
  const [numberMissing, setNumberMissing] = useState(false);
  const [newLocalNumber, setNewLocalNumber] = useState('');
  const [newNumberTouched, setNewNumberTouched] = useState(false);
  const [changeSessionId, setChangeSessionId] = useState<string | null>(null);
  const [changeMaskedPhone, setChangeMaskedPhone] = useState<string | null>(null);
  const [changeConfirmation, setChangeConfirmation] = useState<ConfirmationResult | null>(null);
  const [changeOtp, setChangeOtp] = useState('');
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changeSubmitting, setChangeSubmitting] = useState(false);
  const [changeResendCooldown, setChangeResendCooldown] = useState(0);
  const [confirmingChange, setConfirmingChange] = useState(false);

  // The proof Firebase gave for the code, kept once the code has been accepted. Firebase accepts a
  // code once, so when our own server then fails, the next try sends this again instead of having
  // the used code refused as expired. Kept with the message it came from, so it is never used for
  // a later code or another number. The reset password page does much the same.
  const acceptedProof = useRef<{ from: ConfirmationResult; idToken: string } | null>(null);

  async function proveCode(from: ConfirmationResult, code: string) {
    if (acceptedProof.current?.from === from) return { idToken: acceptedProof.current.idToken, isSecondTry: true };
    const idToken = await confirmPhoneVerificationCode(from, code);
    acceptedProof.current = { from, idToken };
    return { idToken, isSecondTry: false };
  }

  // The account can become verified while this page is open: in the app, in another tab, or by a
  // request of ours whose answer was lost. Asked when the server refuses something, because then
  // there is nothing left to do here and its reason would only confuse.
  function isVerifiedByNow(): Promise<boolean> {
    return userApi.get().then((settings) => settings.phoneVerified, () => false);
  }

  function enterApp() {
    setPhoneVerified(true);
    // Untracked redirect -- see the mount effect below.
    void navigate(afterVerifiedPath);
  }

  const headingRef = useRef<HTMLHeadingElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  // Counts the codes sent because the person asked for another one, which is when the code field
  // takes focus: the button they pressed is now counting down.
  const [resends, setResends] = useState(0);
  useRestoreFocus(loading || sending || changeSubmitting || confirmingChange);
  useFocusOnChange(mode, () => headingRef.current?.focus());
  useFocusOnChange(String(resends), () => codeRef.current?.focus());

  // Ticks the resend cooldown down to 0 once a second. Only runs while there's actually a
  // cooldown in progress, so this is a no-op for almost the entire life of the page.
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [resendCooldown]);

  // Same cooldown mechanism, scoped separately to the Change Number sub-flow's own "Send code"
  // button -- a distinct piece of state rather than reusing resendCooldown above, since the two
  // buttons are independent controls that can each be mid-cooldown on their own schedule.
  useEffect(() => {
    if (changeResendCooldown <= 0) return;
    const id = setInterval(() => setChangeResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [changeResendCooldown]);

  // isUserInitiated distinguishes an explicit "Resend"/"Try again" click from the automatic send
  // on mount -- only a click starts the cooldown below. The auto-send isn't something the user
  // did, so there's nothing to protect against hammering yet; the cooldown exists to stop rapid
  // repeated clicks of the resend control itself, not to make a user wait out an arbitrary timer
  // before their very first chance to ask for a code.
  async function startVerification(isUserInitiated = false) {
    setSending(true);
    setSendError(null);
    setVerifyError(null);
    setOtp('');
    try {
      // The account's real phone number is never carried through router state -- fetched fresh
      // here (this page is only ever reached authenticated, right after register() or login())
      // and handed straight to Firebase, which sends the code itself; this backend never does.
      const settings = await userApi.get();
      if (settings.phoneVerified) {
        enterApp();
        return;
      }
      setPhoneNumber(settings.phoneNumber);
      // Bug fix (review): a Google Sign-In account reaches this page with NO phone number on
      // file at all (AuthService.createGoogleUserRecord leaves it null) -- there is nothing to
      // send a code to yet. Unconditionally calling sendPhoneVerificationCode(null, ...) used to
      // crash Firebase's own SDK with a raw TypeError ("'session' in null") and surface as a
      // generic, unrecoverable-looking "Could not send a verification code" error. Route straight
      // into the same number-entry form the OTP-failure escape hatch below already provides,
      // instead of attempting (and failing) a send with nothing to send to.
      if (!settings.phoneNumber) {
        setNumberMissing(true);
        setMode('enterNewNumber');
        return;
      }
      const result = await sendPhoneVerificationCode(settings.phoneNumber, RECAPTCHA_CONTAINER_ID);
      setConfirmation(result);
      if (isUserInitiated) setResends((n) => n + 1);
    } catch (err: any) {
      // Logged, not just displayed -- a Firebase Auth error here (e.g. auth/too-many-requests,
      // auth/invalid-app-credential) previously vanished into one generic string with zero trace
      // anywhere, making the actual failure pattern undiagnosable from outside one user's own
      // browser. reportHandledError is a no-op with no Sentry DSN configured.
      console.error('VerifyPhone: startVerification failed', err);
      reportHandledError(err, 'verify-phone-send-otp');
      // Same fix ChangePasswordModal.tsx already carries: a consumed/expired invisible-reCAPTCHA
      // widget throws auth/argument-error on reuse, so a "Resend" click right after ANY failure
      // needs a fresh verifier or it fails for a reason that has nothing to do with the retry.
      resetPhoneVerification();
      setSendError(friendlySendError(err));
    } finally {
      setSending(false);
      if (isUserInitiated) setResendCooldown(RESEND_COOLDOWN_SECONDS);
    }
  }

  const sendFirstCode = useEffectEvent(() => { void startVerification(false); });

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    // Found in review while widening how this page gets linked to (the welcome email now points
    // here directly instead of via /app): this route is `allowUnverified`, so ProtectedRoute lets
    // an ALREADY-verified user land on it too -- e.g. reopening the welcome email after finishing
    // verification some other way, or a stale bookmark. Nothing else links here for a verified
    // user (no Settings entry point re-uses this page), so there's no legitimate reason to be here
    // once phoneVerified is true. Without this guard, mount would auto-fire startVerification()
    // and request a brand-new OTP SMS nobody asked for, for a user who's already done.
    //
    // phoneVerified/navigate are listed as deps (satisfying exhaustive-deps honestly rather than
    // suppressing it) but startedRef still makes this effectively mount-only: if phoneVerified
    // later flips true mid-page (handleVerify's own setPhoneVerified call), this re-runs, hits the
    // startedRef guard first, and exits with no cleanup and no double-navigate -- the redirect
    // only ever fires from a true initial mount with phoneVerified already true.
    if (phoneVerified) {
      // Not reported to navigation analytics -- nor are the two post-verification redirects below.
      // A redirect is not an affordance: there is no NavEntryPointId that describes it, and
      // counting it would credit Home with arrivals nobody navigated to.
      void navigate(afterVerifiedPath, { replace: true });
      return;
    }
    sendFirstCode();
    return () => resetPhoneVerification();
  }, [navigate, phoneVerified, afterVerifiedPath]);

  // Always on the page, and so is Change number: ProtectedRoute sends any other authenticated route
  // straight back here for as long as phoneVerified stays false. Both used to appear only when the
  // send failed, which left out the commonest case -- a number mistyped at sign-up, where the code
  // is sent, but to someone else.
  function handleLogout() {
    logout();
    void navigate('/auth');
  }

  function startChangingNumber() {
    setMode('enterNewNumber');
    // Deliberately does NOT touch numberMissing: this is also the handler for confirmNewNumber's
    // own "Wrong number? Change it" link, which is reachable from EITHER the
    // ordinary Change number entry (numberMissing already false, nothing to do) or the Google
    // Sign-In first-time-set flow (numberMissing already true -- and must stay true, or the form
    // wrongly claims a prior number exists and offers a "Back" button into a `verify` state that
    // was never actually reached).
    setNewLocalNumber('');
    setNewNumberTouched(false);
    setChangeError(null);
    // Not carried over from a previous attempt -- a fresh trip into this form is either the
    // first attempt, or the user explicitly asking to target a different number (see "Wrong
    // number? Change it" below), neither of which is the repeated-click the cooldown guards
    // against.
    setChangeResendCooldown(0);
  }

  /** Step 1 of the detour: open a PhoneChangeSession server-side, then have Firebase send a code
   *  to the NEW number directly -- same pattern as startVerification() above, just against
   *  phoneChangeApi.start() instead of userApi.get(). Also what Resend on the next step does: the
   *  number typed here is kept until Change number is pressed. */
  async function sendCodeToNewNumber(isResend = false) {
    if (!PHONE_PATTERN.test(newLocalNumber)) {
      setNewNumberTouched(true);
      return;
    }
    const requestedNumber = `+91${newLocalNumber}`;
    setChangeSubmitting(true);
    setChangeError(null);
    setChangeOtp('');
    try {
      const start = await phoneChangeApi.start(requestedNumber);
      // Kept before the code is sent: starting again has ended the session before this one, so if
      // this send fails, a code from the earlier message must be confirmed against this session.
      setChangeSessionId(start.sessionId);
      setChangeMaskedPhone(start.maskedPhone);
      const result = await sendPhoneVerificationCode(requestedNumber, RECAPTCHA_CONTAINER_ID);
      setChangeConfirmation(result);
      if (isResend) setResends((n) => n + 1);
      setChangeResendCooldown(RESEND_COOLDOWN_SECONDS);
      setMode('confirmNewNumber');
    } catch (err: any) {
      // A rejected number (already claimed, or identical to the one already on file) carries
      // err.response and needs no Firebase-specific logging; a Firebase send failure does not,
      // same distinction ResetPassword.tsx's own requestOtp() catch block makes. It's also the
      // right signal for whether a cooldown belongs here at all -- a backend rejection means the
      // fix is editing the number just typed in, not waiting out a timer before resubmitting the
      // exact same one; only a genuine Firebase-side send failure is the "don't hammer this"
      // case the cooldown exists for.
      if (!err.response) {
        console.error('VerifyPhone: sendCodeToNewNumber failed', err);
        reportHandledError(err, 'verify-phone-change-number-send-otp');
        setChangeResendCooldown(RESEND_COOLDOWN_SECONDS);
      }
      resetPhoneVerification();
      // Wanting a password, which this page has no field for, is what the server answers once the
      // number on the account is verified.
      if (err.response?.data?.errorCode === AUTH_REAUTH_REQUIRED && await isVerifiedByNow()) {
        enterApp();
        return;
      }
      setChangeError(err.response?.data?.message ?? friendlySendError(err));
    } finally {
      setChangeSubmitting(false);
    }
  }

  /** Step 2 of the detour: confirm the code against the NEW number, then commit it -- verifyOtp()
   *  proves control of that number server-side, complete() writes it onto the account and marks
   *  phoneVerified, same as the normal verify flow's own phoneApi.verify() does for the original
   *  number. On a second try the server may already have accepted the code, and refuses it as done;
   *  complete() knows which it is, and answers the same way again if the change went through. */
  async function finishPhoneChange(sessionId: string, idToken: string, isSecondTry: boolean) {
    try {
      await phoneChangeApi.verifyOtp(sessionId, idToken);
    } catch (err) {
      if (!isSecondTry) throw err;
      return phoneChangeApi.complete(sessionId).catch(() => { throw err; });
    }
    return phoneChangeApi.complete(sessionId);
  }

  async function handleConfirmPhoneChange(e: FormEvent) {
    e.preventDefault();
    if (!changeConfirmation || !changeSessionId) return;
    setChangeError(null);
    setConfirmingChange(true);
    try {
      const { idToken, isSecondTry } = await proveCode(changeConfirmation, changeOtp);
      const completed = await finishPhoneChange(changeSessionId, idToken, isSecondTry);
      setPhoneNumber(completed.phoneNumber);
      enterApp();
    } catch (err: any) {
      // Bug fix (found on review, same gap mobile's VerifyPhoneScreen just had): this catch
      // never reported to Sentry, unlike its sibling sendCodeToNewNumber above -- every
      // confirm-step failure (a genuinely expired/wrong code from Firebase) was invisible to
      // monitoring. Same !err.response distinction sendCodeToNewNumber already documents: an
      // ordinary backend rejection has its own server-side trail and doesn't need duplicating
      // here, a Firebase-side failure has none anywhere else.
      if (!err.response) {
        reportHandledError(err, 'verify-phone-change-number-confirm-otp');
      }
      setChangeError(err.response?.data?.message ?? friendlyCodeError(err));
    } finally {
      setConfirmingChange(false);
    }
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (!confirmation) return;
    setVerifyError(null);
    setLoading(true);
    try {
      const { idToken } = await proveCode(confirmation, otp);
      try {
        await phoneApi.verify(idToken);
      } catch (err: any) {
        // The server takes a proof once, so a refusal can also mean the try before this one worked
        // and only its answer was lost.
        if (!err.response || !(await isVerifiedByNow())) throw err;
      }
      enterApp();
    } catch (err: any) {
      // Same gap, same fix as handleConfirmPhoneChange's catch above.
      if (!err.response) {
        reportHandledError(err, 'verify-phone-confirm-otp');
      }
      setVerifyError(err.response?.data?.message ?? friendlyCodeError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell formIsMain>
      <div className="w-full max-w-[400px] mx-auto">
        {mode === 'verify' && (
          <>
            {fromLogin && <p className="text-sm font-medium text-ink mb-1">Welcome back</p>}
            <h1 ref={headingRef} tabIndex={-1} className={HEADING}>Verify your mobile number</h1>
            <p role="status" className="text-sm text-muted mb-6">
              {confirmation ? (
                // "This can take a minute or two" found live: Firebase's OTP send/delivery can be
                // slow (reCAPTCHA + phone-auth latency, worse for +91 numbers), and this screen
                // had nothing telling a waiting user that was expected rather than broken.
                <>Enter the 6-digit code we sent to {phoneNumber ? maskPhone(phoneNumber) : 'your mobile number'}.
                {' '}This can take a minute or two to arrive.</>
              ) : sendError && !sending ? (
                "We haven't sent a code yet."
              ) : (
                <>
                  <Loader2 size={13} className="inline-block animate-spin mr-1.5 -mt-0.5" aria-hidden="true" />
                  Sending a verification code to your mobile number…
                </>
              )}
            </p>

            {(verifyError ?? sendError) && <p role="alert" className="text-danger text-sm mb-4">{verifyError ?? sendError}</p>}

            <form onSubmit={handleVerify}>
              <label htmlFor="verify-phone-otp" className="block text-xs font-medium text-muted mb-1">Verification code</label>
              <input
                ref={codeRef}
                id="verify-phone-otp"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                disabled={!confirmation}
                readOnly={loading}
                className={CODE_FIELD}
              />

              <button type="submit" disabled={loading || !confirmation || otp.length !== 6} className={PRIMARY}>
                {loading ? 'Verifying…' : 'Verify'}
              </button>
            </form>

            <p className="text-sm mt-4 text-center">
              <button
                type="button"
                onClick={() => startVerification(true)}
                disabled={sending || loading || resendCooldown > 0}
                className={TEXT_BUTTON}
              >
                {sending
                  ? 'Sending…'
                  : resendCooldown > 0
                    ? `${sendError ? 'Try again' : 'Resend'} in ${resendCooldown}s`
                    : sendError
                      ? 'Try again'
                      : "Didn't get a code? Resend"}
              </button>
            </p>
            <p className="text-sm mt-3 flex items-center justify-center gap-3">
              <button type="button" onClick={startChangingNumber} disabled={loading} className={TEXT_BUTTON}>Change number</button>
              <span aria-hidden="true" className="text-muted">·</span>
              <button type="button" onClick={handleLogout} className="text-muted hover:text-ink font-medium">Sign out</button>
            </p>
            {NUMBER_USE_NOTE}
          </>
        )}

        {mode === 'enterNewNumber' && (
          <>
            <h1 ref={headingRef} tabIndex={-1} className={HEADING}>
              {numberMissing ? 'Add your mobile number' : 'Change your number'}
            </h1>
            <p className="text-sm text-muted mb-6">
              {numberMissing
                ? "Your account doesn't have a mobile number on file yet. We'll send a code to confirm it's yours."
                : "Enter the mobile number you'd like to use instead. We'll send a code to confirm it's yours before updating your account."}
            </p>

            {changeError && <p role="alert" className="text-danger text-sm mb-4">{changeError}</p>}

            <form onSubmit={(e) => { e.preventDefault(); void sendCodeToNewNumber(); }} noValidate>
              <label htmlFor="new-phone-number" className="block text-xs font-medium text-muted mb-1">
                {numberMissing ? 'Mobile number' : 'New mobile number'}
              </label>
              <div className="relative mb-1">
                <div className="absolute left-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-sm text-ink pointer-events-none select-none">
                  <span>+91</span>
                  <span className="w-px h-4 bg-border" />
                </div>
                <input
                  id="new-phone-number"
                  type="tel"
                  autoComplete="tel-national"
                  inputMode="numeric"
                  readOnly={changeSubmitting}
                  value={newLocalNumber}
                  onChange={(e) => setNewLocalNumber(sanitizeLocalPhoneNumber(e.target.value))}
                  onPaste={(e) => {
                    e.preventDefault();
                    if (changeSubmitting) return;
                    setNewLocalNumber(sanitizePastedPhoneNumber(e.clipboardData.getData('text')));
                  }}
                  onBlur={() => setNewNumberTouched(true)}
                  placeholder="XXXXXXXXXX"
                  maxLength={10}
                  className="w-full border border-border rounded-lg pl-[3.75rem] pr-3 py-2.5 text-sm bg-card text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <p className="text-2xs mb-4 min-h-3.5">
                {newNumberTouched && !PHONE_PATTERN.test(newLocalNumber) && (
                  <span className="text-danger">Enter a 10-digit mobile number starting with 6, 7, 8 or 9.</span>
                )}
              </p>

              <button type="submit" disabled={changeSubmitting || changeResendCooldown > 0} className={PRIMARY}>
                {changeSubmitting
                  ? 'Sending…'
                  : changeResendCooldown > 0
                    ? `Send code in ${changeResendCooldown}s`
                    : 'Send code'}
              </button>
            </form>

            <p className="text-sm mt-4 flex items-center justify-center gap-3">
              {/* No "Back" for an account with no number -- unlike the ordinary Change Number entry,
                  there is no working `verify` mode to return to: there was never a number to send a
                  code to in the first place (see startVerification's own comment). */}
              {!numberMissing && (
                <>
                  <button type="button" onClick={() => setMode('verify')} disabled={changeSubmitting} className={TEXT_BUTTON}>Back</button>
                  <span aria-hidden="true" className="text-muted">·</span>
                </>
              )}
              {/* Half an hour after signing in, the server asks for a new sign-in before it takes a
                  number, and says so in the message above. */}
              <button type="button" onClick={handleLogout} className="text-muted hover:text-ink font-medium">Sign out</button>
            </p>
            {NUMBER_USE_NOTE}
          </>
        )}

        {mode === 'confirmNewNumber' && (
          <>
            <h1 ref={headingRef} tabIndex={-1} className={HEADING}>Confirm your number</h1>
            <p className="text-sm text-muted mb-6">
              Enter the 6-digit code we sent to {changeMaskedPhone ?? 'your new number'}. This can take a minute or two to arrive.
            </p>

            {changeError && <p role="alert" className="text-danger text-sm mb-4">{changeError}</p>}

            <form onSubmit={handleConfirmPhoneChange}>
              <label htmlFor="confirm-new-number-otp" className="block text-xs font-medium text-muted mb-1">Verification code</label>
              <input
                ref={codeRef}
                id="confirm-new-number-otp"
                value={changeOtp}
                onChange={(e) => setChangeOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                readOnly={confirmingChange}
                className={CODE_FIELD}
              />

              <button type="submit" disabled={confirmingChange || changeSubmitting || changeOtp.length !== 6} className={PRIMARY}>
                {confirmingChange ? 'Confirming…' : 'Confirm number'}
              </button>
            </form>

            <p className="text-sm mt-4 text-center">
              <button
                type="button"
                onClick={() => void sendCodeToNewNumber(true)}
                disabled={changeSubmitting || confirmingChange || changeResendCooldown > 0}
                className={TEXT_BUTTON}
              >
                {changeSubmitting
                  ? 'Sending…'
                  : changeResendCooldown > 0
                    ? `Resend in ${changeResendCooldown}s`
                    : "Didn't get a code? Resend"}
              </button>
            </p>
            <p className="text-sm mt-3 text-center">
              <button type="button" onClick={startChangingNumber} disabled={changeSubmitting || confirmingChange} className={TEXT_BUTTON}>
                Wrong number? Change it
              </button>
            </p>
          </>
        )}

        {/* Anchor for Firebase's invisible reCAPTCHA -- shared by the original verify flow above
            and the Change Number detour, never visibly rendered, but must exist in the DOM before
            sendPhoneVerificationCode() runs. */}
        <div id={RECAPTCHA_CONTAINER_ID} />
      </div>
    </AuthShell>
  );
}
