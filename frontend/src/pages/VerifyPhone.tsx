import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CODE_LENGTH } from '../components/CodeBoxes';
import { useCountdown } from '../hooks/useCountdown';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { phoneApi, phoneChangeApi, userApi } from '../api/endpoints';
import { AUTH_PHONE_ALREADY_REGISTERED, AUTH_REAUTH_REQUIRED } from '../api/errorCodes';
import { useAuth } from '../context/AuthContext';
import {
  sendPhoneVerificationCode,
  confirmPhoneVerificationCode,
  resetPhoneVerification,
  resumePhoneVerification,
  friendlySendError,
} from '../lib/phoneAuth';
import { playEntry } from '../lib/entryOpening';
import { firstNameOf } from '../lib/firstName';
import { forgetPendingPhoneCode, pendingNumberChange, pendingPhoneCode, rememberPhoneCode } from '../lib/pendingPhoneCode';
import { friendlyCodeError } from '../lib/phoneCodeError';
import { reportHandledError } from '../lib/monitoring';
import { maskPhone } from '../lib/maskPhone';
import { withTimeLimit } from '../lib/timeLimit';
import { PHONE_PATTERN, sanitizeLocalPhoneNumber, sanitizePastedPhoneNumber } from '../lib/localPhoneNumber';
import { returnToFromState } from '../lib/returnTo';
import { useRestoreFocus } from '../lib/useRestoreFocus';
import { BrandLink } from './auth-entry/AuthBrandPanel';
import { useFocusOnChange } from './auth-entry/useFocusOnChange';
import { CodeStep, type CodeProblem } from './verify-phone/CodeStep';
import { HEADING, LINK, PRIMARY, SUB } from './verify-phone/styles';
import '../components/entry-opening.css';
import type { ConfirmationResult } from 'firebase/auth';

const RECAPTCHA_CONTAINER_ID = 'verify-phone-recaptcha';

// How long until another code can be asked for. A new text stops the code in the one before it, and
// texts can take a minute or two, so asking again at once usually made things worse. Firebase's own
// auth/too-many-requests is the real limit.
const RESEND_AFTER_MS = 60_000;
// After a send that failed, where there is no earlier text to wait for.
const RETRY_SEND_AFTER_MS = 30_000;
// How long our own server gets to answer. Everything else on the page is out of reach while a code is
// being checked, so without a limit a dead connection would leave no way on but a reload.
const ANSWER_WITHIN_MS = 20_000;

/** What to say about a code that did not get through, and whether the code itself was the trouble. */
function codeProblem(err: any): CodeProblem {
  const answer = err.response?.data?.message;
  if (answer) return { text: answer, wrong: false };
  switch (err.code) {
    case 'auth/invalid-verification-code':
      return { text: "That code doesn't match. Please type it again.", wrong: true };
    case 'auth/code-expired':
      return { text: friendlyCodeError(err), wrong: true };
    case 'auth/network-request-failed':
    case 'ERR_NETWORK':
    case 'ECONNABORTED':
    case 'ETIMEDOUT':
      return { text: `${friendlyCodeError(err)} Your code is still here.`, wrong: false };
    default:
      return { text: friendlyCodeError(err), wrong: false };
  }
}

/** The whole number, spaced to be read: a new sign-up checks it for typing mistakes. */
function spacedNumber(phone: string): string {
  return phone.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
}

export default function VerifyPhone() {
  useDocumentTitle('Verify your mobile number — Fynora');
  const navigate = useNavigate();
  const location = useLocation();
  // Someone signing in again who still hasn't verified, not a new sign-up (AuthEntry.tsx sets it for
  // the first only). They see the number masked, and the quick way into the app.
  const fromLogin = Boolean((location.state as { fromLogin?: boolean } | null)?.fromLogin);
  // Where to go once verified: the /app page the user originally asked for (forwarded here by
  // AuthEntry or ProtectedRoute, validated in lib/returnTo.ts), else the dashboard.
  const afterVerifiedPath = returnToFromState(location.state) ?? '/app';
  const { fullName, phoneVerified, setPhoneVerified, logout } = useAuth();
  const [otp, setOtp] = useState('');
  // Kept as two separate states rather than one -- a failed *send* (Firebase down, bad config,
  // quota) means the user has no code at all and can only try again, change the number or sign
  // out; a failed *verify* (mistyped/expired code) means a code did arrive and the fix is retyping.
  const [sendError, setSendError] = useState<string | null>(null);
  const [problem, setProblem] = useState<CodeProblem | null>(null);
  const [phoneNumber, setPhoneNumber] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  // `done` from the moment our server has confirmed a number until the app is open.
  const [checking, setChecking] = useState<'no' | 'checking' | 'done'>('no');
  // Anything went wrong on the way: the way into the app is then the quick one.
  const [hadTrouble, setHadTrouble] = useState(false);
  const [sending, setSending] = useState(false);
  const [secondsToResend, allowResendAt] = useCountdown();
  const startedRef = useRef(false);
  // Signing out clears the code kept for a reload. One still being sent must not put it back.
  const signedOutRef = useRef(false);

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
  const [numberTaken, setNumberTaken] = useState(false);
  const [changeSubmitting, setChangeSubmitting] = useState(false);
  const [secondsToChangeResend, allowChangeResendAt] = useCountdown();

  // The proof Firebase gave for the code, kept once the code has been accepted. Firebase accepts a
  // code once, so when our own server then fails, the next try sends this again instead of having
  // the used code refused as expired. Kept with the message it came from, so it is never used for
  // a later code or another number. The reset password page does much the same.
  const [acceptedProof, setAcceptedProof] = useState<{ from: ConfirmationResult; idToken: string } | null>(null);

  async function proveCode(from: ConfirmationResult, code: string) {
    if (acceptedProof?.from === from) return { idToken: acceptedProof.idToken, isSecondTry: true };
    const idToken = await confirmPhoneVerificationCode(from, code);
    setAcceptedProof({ from, idToken });
    // Used now: a reload must not go on with it.
    forgetPendingPhoneCode();
    return { idToken, isSecondTry: false };
  }

  // The account can become verified while this page is open: in the app, in another tab, or by a
  // request of ours whose answer was lost. Asked when the server refuses something, because then
  // there is nothing left to do here and its reason would only confuse.
  function isVerifiedByNow(): Promise<boolean> {
    return withTimeLimit(userApi.get(), ANSWER_WITHIN_MS).then((settings) => settings.phoneVerified, () => false);
  }

  function enterApp() {
    forgetPendingPhoneCode();
    setPhoneVerified(true);
    // Untracked redirect -- see the mount effect below.
    void navigate(afterVerifiedPath);
  }

  /** The number is verified: from the boxes on the page into the app. */
  function walkIn(digits: string) {
    setChecking('done');
    // So a phone puts its keyboard away now, and not in the middle of the way in.
    codeRef.current?.blur();
    playEntry({
      digits,
      boxes: [...(boxesRef.current?.children ?? [])].map((box) => box.getBoundingClientRect()),
      name: firstNameOf(fullName),
      short: fromLogin || hadTrouble,
      go: enterApp,
    });
  }

  function codeFailed(err: any, context: string) {
    // Same !err.response distinction as the sends below: a refusal by our own server has its own
    // trail there, a failure on Firebase's side has none anywhere else.
    if (!err.response) reportHandledError(err, context);
    setProblem(codeProblem(err));
    setHadTrouble(true);
    setChecking('no');
  }

  const headingRef = useRef<HTMLHeadingElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const boxesRef = useRef<HTMLDivElement>(null);
  // Counts the codes sent. The code field takes focus when one is ready, unless the person has gone
  // to something else meanwhile.
  const [codesSent, setCodesSent] = useState(0);
  // Nothing has ever been sent, so there is no code to type: a page of its own.
  const couldNotSend = mode === 'verify' && sendError !== null && !confirmation && !sending;
  useRestoreFocus(changeSubmitting);
  useFocusOnChange(`${mode} ${couldNotSend}`, () => headingRef.current?.focus());
  useFocusOnChange(String(codesSent), () => {
    const now = document.activeElement;
    if (now === document.body || now === headingRef.current) codeRef.current?.focus();
  });

  // isUserInitiated distinguishes asking for another code from the automatic send on opening the
  // page. Opening it goes on with a code sent in the last few minutes (see pendingPhoneCode.ts), and
  // if that first send fails, the person can try again at once.
  async function startVerification(isUserInitiated = false) {
    setSending(true);
    setSendError(null);
    setProblem(null);
    setOtp('');
    try {
      // The account's real phone number is never carried through router state -- fetched fresh
      // here (this page is only ever reached authenticated, right after register() or login())
      // and handed straight to Firebase, which sends the code itself; this backend never does.
      const settings = await withTimeLimit(userApi.get(), ANSWER_WITHIN_MS);
      if (settings.phoneVerified) {
        enterApp();
        return;
      }
      setPhoneNumber(settings.phoneNumber);
      const change = isUserInitiated ? null : pendingNumberChange();
      if (change) {
        // Reloaded while waiting for the code to a number being added or changed. Before the checks
        // below: the number on the account is missing, or is the wrong one.
        setNumberMissing(!settings.phoneNumber);
        setChangeSessionId(change.changeSessionId);
        setChangeMaskedPhone(change.maskedPhone);
        setChangeConfirmation(resumePhoneVerification(change.verificationId));
        allowChangeResendAt(change.sentAt + RESEND_AFTER_MS);
        setMode('confirmNewNumber');
        setCodesSent((n) => n + 1);
        return;
      }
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
      const pending = isUserInitiated ? null : pendingPhoneCode(settings.phoneNumber);
      if (pending) {
        setConfirmation(resumePhoneVerification(pending.verificationId));
        allowResendAt(pending.sentAt + RESEND_AFTER_MS);
      } else {
        const result = await sendPhoneVerificationCode(settings.phoneNumber, RECAPTCHA_CONTAINER_ID);
        if (!signedOutRef.current) rememberPhoneCode(result.verificationId, settings.phoneNumber);
        setConfirmation(result);
        allowResendAt(Date.now() + RESEND_AFTER_MS);
      }
      setCodesSent((n) => n + 1);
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
      setHadTrouble(true);
      if (isUserInitiated) allowResendAt(Date.now() + RETRY_SEND_AFTER_MS);
    } finally {
      setSending(false);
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
    // later flips true mid-page (enterApp's own setPhoneVerified call), this re-runs, hits the
    // startedRef guard first, and exits with no cleanup and no double-navigate -- the redirect
    // only ever fires from a true initial mount with phoneVerified already true.
    if (phoneVerified) {
      // Not reported to navigation analytics -- nor is the redirect once a number is verified.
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
    signedOutRef.current = true;
    logout();
    void navigate('/auth');
  }

  function startChangingNumber() {
    // That number is being left, so a reload must not come back to it.
    if (mode === 'confirmNewNumber') forgetPendingPhoneCode();
    setMode('enterNewNumber');
    // Deliberately does NOT touch numberMissing: this is also the handler for confirmNewNumber's
    // own "Change" link, which is reachable from EITHER the
    // ordinary Change number entry (numberMissing already false, nothing to do) or the Google
    // Sign-In first-time-set flow (numberMissing already true -- and must stay true, or the form
    // wrongly claims a prior number exists and offers a "Back" button into a `verify` state that
    // was never actually reached).
    setNewLocalNumber('');
    setNewNumberTouched(false);
    setChangeError(null);
    // Not carried over from a previous attempt -- a fresh trip into this form is either the
    // first attempt, or the user explicitly asking to target a different number, neither of which is
    // the repeated-click the cooldown guards against.
    setNumberTaken(false);
    setProblem(null);
    allowChangeResendAt(0);
  }

  function backToVerify() {
    setMode('verify');
    // After a reload straight into the step above, nothing has been sent to the account's own number.
    if (!confirmation && !sending && !sendError) void startVerification();
  }

  /** Step 1 of the detour: open a PhoneChangeSession server-side, then have Firebase send a code
   *  to the NEW number directly -- same pattern as startVerification() above, just against
   *  phoneChangeApi.start() instead of userApi.get(). Also what Resend on the next step does: the
   *  number typed here is kept until Change number is pressed. */
  async function sendCodeToNewNumber() {
    if (!PHONE_PATTERN.test(newLocalNumber)) {
      setNewNumberTouched(true);
      return;
    }
    const requestedNumber = `+91${newLocalNumber}`;
    setChangeSubmitting(true);
    setChangeError(null);
    setNumberTaken(false);
    setProblem(null);
    setChangeOtp('');
    try {
      const start = await withTimeLimit(phoneChangeApi.start(requestedNumber), ANSWER_WITHIN_MS);
      // Kept before the code is sent: starting again has ended the session before this one, so if
      // this send fails, a code from the earlier message must be confirmed against this session.
      setChangeSessionId(start.sessionId);
      setChangeMaskedPhone(start.maskedPhone);
      if (mode === 'confirmNewNumber') forgetPendingPhoneCode();
      const result = await sendPhoneVerificationCode(requestedNumber, RECAPTCHA_CONTAINER_ID);
      if (!signedOutRef.current) rememberPhoneCode(result.verificationId, requestedNumber, start.sessionId);
      setChangeConfirmation(result);
      setCodesSent((n) => n + 1);
      allowChangeResendAt(Date.now() + RESEND_AFTER_MS);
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
        allowChangeResendAt(Date.now() + RETRY_SEND_AFTER_MS);
      }
      resetPhoneVerification();
      // Wanting a password, which this page has no field for, is what the server answers once the
      // number on the account is verified.
      if (err.response?.data?.errorCode === AUTH_REAUTH_REQUIRED && await isVerifiedByNow()) {
        enterApp();
        return;
      }
      const taken = err.response?.data?.errorCode === AUTH_PHONE_ALREADY_REGISTERED;
      setNumberTaken(taken);
      setHadTrouble(true);
      setChangeError(taken
        ? 'This number is already on another Fynora account. If that is you, sign in to it instead.'
        : err.response?.data?.message ?? friendlySendError(err));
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

  async function confirmChange(code: string) {
    if (!changeConfirmation || !changeSessionId || checking !== 'no') return;
    setProblem(null);
    setChangeError(null);
    setChecking('checking');
    try {
      const { idToken, isSecondTry } = await proveCode(changeConfirmation, code);
      await withTimeLimit(finishPhoneChange(changeSessionId, idToken, isSecondTry), ANSWER_WITHIN_MS);
      walkIn(code);
    } catch (err: any) {
      if (err.code === 'auth/code-expired') {
        forgetPendingPhoneCode();
        allowChangeResendAt(0);
      }
      codeFailed(err, 'verify-phone-change-number-confirm-otp');
    }
  }

  async function verify(code: string) {
    if (!confirmation || checking !== 'no') return;
    setProblem(null);
    setSendError(null);
    setChecking('checking');
    try {
      const { idToken } = await proveCode(confirmation, code);
      try {
        await withTimeLimit(phoneApi.verify(idToken), ANSWER_WITHIN_MS);
      } catch (err: any) {
        // The server takes a proof once, so a refusal can also mean the try before this one worked
        // and only its answer was lost.
        if (!err.response || !(await isVerifiedByNow())) throw err;
      }
      walkIn(code);
    } catch (err: any) {
      if (err.code === 'auth/code-expired') {
        forgetPendingPhoneCode();
        allowResendAt(0);
      }
      codeFailed(err, 'verify-phone-confirm-otp');
    }
  }

  const numberInvalid = newNumberTouched && !PHONE_PATTERN.test(newLocalNumber);
  const stage = checking === 'no' ? 'ready' as const : checking;
  const refs = { headingRef, codeRef, boxesRef };

  return (
    <div className="verify-page min-h-dvh flex flex-col">
      <header className="flex items-center justify-between px-5 sm:px-8 pt-4 sm:pt-6">
        <BrandLink size={30} className="" />
        <button type="button" onClick={handleLogout} className={`${LINK} ${checking === 'no' ? '' : 'invisible'}`}>Sign out</button>
      </header>

      <main className="w-full max-w-[32rem] mx-auto px-5 pt-[clamp(2rem,9vh,6.5rem)] pb-10 text-center">
        {mode === 'verify' && !couldNotSend && (
          <CodeStep
            {...refs}
            number={phoneNumber && (fromLogin ? maskPhone(phoneNumber) : spacedNumber(phoneNumber))}
            code={otp}
            onCode={(code) => { setOtp(code); setProblem(null); if (code.length === CODE_LENGTH) void verify(code); }}
            stage={sending || !confirmation ? 'sending' : stage}
            problem={problem}
            sendError={sendError}
            accepted={acceptedProof !== null && acceptedProof.from === confirmation}
            onRetry={() => void verify(otp)}
            onResend={() => void startVerification(true)}
            secondsToResend={secondsToResend}
            onChangeNumber={startChangingNumber}
          />
        )}

        {couldNotSend && (
          <>
            <h1 ref={headingRef} tabIndex={-1} className={HEADING}>We couldn't send the code</h1>
            <p role="alert" className="text-[0.9375rem] text-muted mb-6">{sendError}</p>
            <button type="button" onClick={() => void startVerification(true)} disabled={secondsToResend > 0} className={PRIMARY}>
              {secondsToResend > 0 ? `Try again in ${secondsToResend}s` : 'Try again'}
            </button>
            <button type="button" onClick={startChangingNumber} className={`${LINK} mt-2`}>Use a different number</button>
          </>
        )}

        {mode === 'enterNewNumber' && (
          <>
            <h1 ref={headingRef} tabIndex={-1} className={HEADING}>
              {numberMissing ? 'Add your mobile number' : 'Change your number'}
            </h1>
            <p className={SUB}>We'll text a 6-digit code to check it's yours.</p>

            <form onSubmit={(e) => { e.preventDefault(); void sendCodeToNewNumber(); }} noValidate className="max-w-[21.875rem] mx-auto mt-4 text-left">
              <label htmlFor="new-phone-number" className="block text-sm font-semibold text-ink mb-2">Mobile number</label>
              <div className="flex items-center gap-2.5 h-[3.875rem] px-4 rounded-xl2 border-2 border-ink/60 focus-within:border-ink bg-card font-display font-bold text-[1.375rem] text-ink">
                <span className="text-muted select-none" aria-hidden="true">+91</span>
                <input
                  id="new-phone-number"
                  type="tel"
                  autoComplete="tel-national"
                  inputMode="numeric"
                  readOnly={changeSubmitting}
                  value={newLocalNumber}
                  onChange={(e) => { setNewLocalNumber(sanitizeLocalPhoneNumber(e.target.value)); setNumberTaken(false); setChangeError(null); }}
                  onPaste={(e) => {
                    e.preventDefault();
                    if (changeSubmitting) return;
                    setNewLocalNumber(sanitizePastedPhoneNumber(e.clipboardData.getData('text')));
                    setNumberTaken(false);
                    setChangeError(null);
                  }}
                  onBlur={() => setNewNumberTouched(true)}
                  placeholder="10 digits"
                  maxLength={10}
                  aria-describedby="new-phone-number-hint"
                  aria-invalid={numberInvalid || numberTaken || undefined}
                  className="w-full min-w-0 bg-transparent tracking-wide focus:outline-none placeholder:font-medium placeholder:text-muted"
                />
              </div>
              <p id="new-phone-number-hint" className="text-xs text-danger mt-1.5 min-h-4">
                {numberInvalid && 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.'}
              </p>
              {changeError && <p role="alert" className="text-sm font-medium text-danger mb-3">{changeError}</p>}

              {numberTaken ? (
                <button type="button" onClick={handleLogout} className={`${PRIMARY} mt-2`}>Sign in instead</button>
              ) : (
                <button type="submit" disabled={changeSubmitting || secondsToChangeResend > 0} className={`${PRIMARY} mt-2`}>
                  {changeSubmitting ? 'Sending…' : secondsToChangeResend > 0 ? `Send code in ${secondsToChangeResend}s` : 'Send code'}
                </button>
              )}
            </form>

            {/* No "Back" for an account with no number -- unlike the ordinary Change number entry,
                there is no code step to return to: there was never a number to send a code to in the
                first place (see startVerification's own comment). */}
            {!numberMissing && (
              <button type="button" onClick={backToVerify} disabled={changeSubmitting} className={`${LINK} mt-2`}>Back</button>
            )}
          </>
        )}

        {mode === 'confirmNewNumber' && (
          <CodeStep
            {...refs}
            number={fromLogin || !newLocalNumber ? changeMaskedPhone : spacedNumber(`+91${newLocalNumber}`)}
            code={changeOtp}
            onCode={(code) => { setChangeOtp(code); setProblem(null); if (code.length === CODE_LENGTH) void confirmChange(code); }}
            stage={changeSubmitting ? 'sending' : stage}
            problem={problem}
            sendError={changeError}
            accepted={acceptedProof !== null && acceptedProof.from === changeConfirmation}
            onRetry={() => void confirmChange(changeOtp)}
            // After a reload the whole number is not known here, and has to be typed again.
            onResend={() => { if (newLocalNumber) void sendCodeToNewNumber(); else startChangingNumber(); }}
            secondsToResend={secondsToChangeResend}
            onChangeNumber={startChangingNumber}
          />
        )}

        {/* Anchor for Firebase's invisible reCAPTCHA -- shared by the original verify flow above
            and the Change Number detour, never visibly rendered, but must exist in the DOM before
            sendPhoneVerificationCode() runs. */}
        <div id={RECAPTCHA_CONTAINER_ID} />
      </main>

      <footer className="mt-auto px-8 pb-6 text-center text-muted">
        <p className="text-[0.8125rem] leading-relaxed">
          For sign-in codes and account security, never marketing. Google's service sends the text.
        </p>
        <p className="mt-3 text-2xs flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <span>© {new Date().getFullYear()} Fynora Technovation LLP</span>
          <Link to="/terms" className="hover:text-ink">Terms</Link>
          <Link to="/privacy" className="hover:text-ink">Privacy</Link>
          <Link to="/trust" className="hover:text-ink">Trust &amp; Security</Link>
        </p>
      </footer>
    </div>
  );
}
