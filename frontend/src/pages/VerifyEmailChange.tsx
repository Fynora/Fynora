import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { emailChangeApi } from '../api/endpoints';
import { isTemporaryFailure, linkFailureMessage } from '../lib/linkFailure';
import { trackNavigation } from '../lib/trackNavigation';
import { AuthShell } from './auth-entry/AuthShell';
import { useFocusOnChange } from './auth-entry/useFocusOnChange';

const PRIMARY = 'block text-center w-full bg-primary hover:bg-primary-dark active:scale-[0.98] transition-transform text-on-primary rounded-lg py-2.5 text-sm font-semibold';

/**
 * Phase 4 (change email). Lands from the link ChangeEmailModal/EmailChangeService emails to the
 * NEW address. Same "read the params, call the endpoint(s) on mount, three states" shape as
 * VerifyEmail.tsx (registration's equivalent page), with two differences: this one needs BOTH
 * sessionId and token from the link (see EmailChangeService.start's own doc comment on why the
 * link carries both), and it chains verify() straight into complete() -- there's no reason to make
 * a second round trip from a still-open browser tab when landing here already proves the whole
 * point of both calls.
 *
 * Bug fix (self-review): verify() requires the session to be exactly STARTED server-side, so
 * revisiting this page (refresh, a double-click, opening the link a second time) after an
 * earlier visit already advanced it past STARTED fails verify() with a generic "already
 * completed" message -- even when the email change genuinely succeeded the first time. complete()
 * is idempotent and authoritative about the real outcome either way, so a verify() failure falls
 * back to it rather than giving up immediately: if the session really was already fully done,
 * complete() returns the same success response it did the first time; if verify() failed for a
 * real reason (bad/expired token), complete() fails too (the session never reached EMAIL_VERIFIED),
 * and verify()'s own message is shown -- it's normally the more specific one. Unless complete()
 * never got an answer: then whether the change went through is not known, and the page says so and
 * offers another try instead of showing verify()'s "already done".
 *
 * Reached inside the authenticated app shell (ProtectedRoute), unlike VerifyEmail.tsx: both
 * backend endpoints require the caller to already be logged in as the account making the change
 * (see EmailChangeService's own doc comment on why this stays an authenticated flow, not a public
 * one like password reset).
 */
export default function VerifyEmailChange() {
  useDocumentTitle('Confirm your new email — Fynora');
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get('sessionId');
  const token = searchParams.get('token');
  const linkComplete = Boolean(sessionId && token);
  const [view, setView] = useState<'checking' | 'done' | 'failed' | 'incomplete'>(linkComplete ? 'checking' : 'incomplete');
  const [failure, setFailure] = useState({ message: '', canRetry: false });
  const [newEmail, setNewEmail] = useState('');
  const [attempt, setAttempt] = useState(1);

  const headingRef = useRef<HTMLHeadingElement>(null);
  useFocusOnChange(view, () => headingRef.current?.focus());

  useEffect(() => {
    if (!sessionId || !token) return;
    let current = true;

    async function run(id: string, t: string) {
      try {
        await emailChangeApi.verify(id, t);
      } catch (verifyErr: any) {
        try {
          return await emailChangeApi.complete(id);
        } catch (completeErr: any) {
          throw isTemporaryFailure(completeErr) ? completeErr : verifyErr;
        }
      }
      return emailChangeApi.complete(id);
    }

    run(sessionId, token).then(
      (res) => {
        if (!current) return;
        setNewEmail(res.email);
        setView('done');
      },
      (err: any) => {
        if (!current) return;
        setFailure({ message: linkFailureMessage(err), canRetry: isTemporaryFailure(err) });
        setView('failed');
      },
    );
    return () => { current = false; };
  }, [sessionId, token, attempt]);

  function tryAgain() {
    setView('checking');
    setAttempt((n) => n + 1);
  }

  const heading = {
    checking: 'Confirming your new email…',
    done: 'Email updated',
    failed: "We couldn't confirm your new email",
    incomplete: 'This link is incomplete',
  }[view];

  const canRetry = view === 'failed' && failure.canRetry;

  return (
    <AuthShell formIsMain>
      <div className="w-full max-w-[400px] mx-auto">
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-bold text-ink mb-1 focus:outline-none">{heading}</h1>
        <p className="text-sm text-muted break-words mb-6">
          {view === 'checking' && 'This takes a moment.'}
          {view === 'done' && <>Your account email is now <strong className="text-ink">{newEmail}</strong>. Use it to sign in from now on.</>}
          {view === 'failed' && failure.message}
          {view === 'incomplete' && 'Open it again from your email, or start the change again from your profile.'}
        </p>

        {canRetry && <button type="button" onClick={tryAgain} className={PRIMARY}>Try again</button>}
        {view !== 'checking' && (
          <p className={canRetry ? 'text-sm mt-4 text-center' : ''}>
            <Link
              to="/app/profile"
              onClick={() => trackNavigation('profile', 'contextual')}
              className={canRetry ? 'text-primary font-medium' : PRIMARY}
            >
              Back to Profile
            </Link>
          </p>
        )}

        {/* Mobile has no way to intercept this page's own https:// URL directly (no hosted
            apple-app-site-association/assetlinks.json for a true universal/app link -- see
            mobile/src/navigation/RootNavigator.tsx's own doc comment on that), so anyone reading
            the confirmation email on their phone needs an explicit way in. finora:// is the custom
            scheme RootNavigator's `linking` config registers for exactly this sessionId/token
            path. Shown whenever both are present, independent of this page's own verify/complete
            state -- someone reading this email on a phone likely wants to jump straight to the
            app rather than wait for (or even trigger) this browser tab's own attempt. */}
        {sessionId && token && (
          <p className="text-sm mt-4 text-center">
            <a
              href={`finora://email-change-verify?sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(token)}`}
              className="text-primary font-medium"
            >
              Open in the Fynora app
            </a>
          </p>
        )}
      </div>
    </AuthShell>
  );
}
