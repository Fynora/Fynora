import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useAuth } from '../context/AuthContext';
import { authApi } from '../api/endpoints';
import { isTemporaryFailure, linkFailureMessage } from '../lib/linkFailure';
import { trackNavigation } from '../lib/trackNavigation';
import { AuthShell } from './auth-entry/AuthShell';
import { useFocusOnChange } from './auth-entry/useFocusOnChange';

const PRIMARY = 'block text-center w-full bg-primary hover:bg-primary-dark active:scale-[0.98] transition-transform text-on-primary rounded-lg py-2.5 text-sm font-semibold';

/**
 * D-23. Lands from the link in the verification email (register(), or a fresh one loginWithGoogle
 * sends when it finds a matching but not-yet-verified account -- see AuthContext.loginWithGoogle's
 * own error message). Reads the token and calls the endpoint on mount: no second factor, no form.
 *
 * Both kinds of reader arrive here. The link sent by sign-up only works in a signed-in browser (see
 * authApi.verifyEmail), and that reader goes on to the app; the Google and Apple one is for someone
 * who is not signed in. A signed-in reader whose link failed can have a new one sent from Profile.
 * A sign-up link opened without that session is refused unspent, so signing in comes back here.
 */
export default function VerifyEmail() {
  useDocumentTitle('Verify your email — Fynora');
  const [searchParams] = useSearchParams();
  const { search } = useLocation();
  const token = searchParams.get('token');
  const { token: session, bootstrapping } = useAuth();
  const signedIn = session !== null;
  const [outcome, setOutcome] = useState<'checking' | 'done' | 'failed' | 'needsSession' | 'incomplete'>(token ? 'checking' : 'incomplete');
  const [failure, setFailure] = useState({ message: '', canRetry: false });
  const [attempt, setAttempt] = useState(1);

  // The link is usually answered before this browser's session is restored, and every ending below
  // depends on whether there is one.
  const view = bootstrapping ? 'checking' : outcome;

  const headingRef = useRef<HTMLHeadingElement>(null);
  useFocusOnChange(view, () => headingRef.current?.focus());

  useEffect(() => {
    if (!token) return;
    let current = true;
    authApi.verifyEmail(token).then(
      () => { if (current) setOutcome('done'); },
      (err: any) => {
        if (!current) return;
        setFailure({ message: linkFailureMessage(err), canRetry: isTemporaryFailure(err) });
        setOutcome(err?.response?.status === 403 ? 'needsSession' : 'failed');
      },
    );
    return () => { current = false; };
  }, [token, attempt]);

  function tryAgain() {
    setOutcome('checking');
    setAttempt((n) => n + 1);
  }

  const heading = {
    checking: 'Verifying your email…',
    done: 'Email verified',
    failed: "We couldn't verify your email",
    needsSession: signedIn ? "We couldn't verify your email" : 'Sign in to verify your email',
    incomplete: 'This link is incomplete',
  }[view];

  // Where a reader whose link did not work goes next.
  const wayOn = signedIn
    ? { to: '/app/profile', label: 'Go to your profile', onClick: () => trackNavigation('profile', 'contextual') }
    : { to: '/auth', label: 'Go to sign in', onClick: undefined };

  return (
    <AuthShell formIsMain>
      <div className="w-full max-w-[400px] mx-auto">
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-bold text-ink mb-1 focus:outline-none">{heading}</h1>

        {view === 'checking' && <p className="text-sm text-muted">This takes a moment.</p>}

        {view === 'done' && (
          <>
            <p className="text-sm text-muted mb-6">
              {signedIn
                ? "You're all set."
                : "You're all set. If you were signing in with Google or Apple, go back and try again."}
            </p>
            {signedIn
              ? <Link to="/app" onClick={() => trackNavigation('home', 'contextual')} className={PRIMARY}>Continue to Fynora</Link>
              : <Link to="/auth" className={PRIMARY}>Continue to sign in</Link>}
          </>
        )}

        {view === 'needsSession' && (signedIn ? (
          <>
            <p className="text-sm text-muted mb-6">
              This link is for a different Fynora account. Sign out, then open it again from your email.
            </p>
            <Link to={wayOn.to} onClick={wayOn.onClick} className={PRIMARY}>{wayOn.label}</Link>
          </>
        ) : (
          <>
            <p className="text-sm text-muted mb-6">Sign in to Fynora on this device to finish verifying your email.</p>
            <Link to="/auth" state={{ from: `/verify-email${search}` }} className={PRIMARY}>Sign in</Link>
          </>
        ))}

        {(view === 'failed' || view === 'incomplete') && (
          <>
            <p className="text-sm text-muted mb-6">
              {view === 'failed' ? failure.message : 'Open it again from your email.'}
            </p>
            {view === 'failed' && failure.canRetry ? (
              <>
                <button type="button" onClick={tryAgain} className={PRIMARY}>Try again</button>
                <p className="text-sm mt-4 text-center">
                  <Link to={wayOn.to} onClick={wayOn.onClick} className="text-primary font-medium">{wayOn.label}</Link>
                </p>
              </>
            ) : (
              <Link to={wayOn.to} onClick={wayOn.onClick} className={PRIMARY}>{wayOn.label}</Link>
            )}
          </>
        )}
      </div>
    </AuthShell>
  );
}
