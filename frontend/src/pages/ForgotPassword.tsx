import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRestoreFocus } from '../lib/useRestoreFocus';
import { authApi } from '../api/endpoints';
import { AuthShell } from './auth-entry/AuthShell';
import { EMAIL_PATTERN } from './auth-entry/identifierPatterns';
import { useFocusOnChange } from './auth-entry/useFocusOnChange';

export default function ForgotPassword() {
  useDocumentTitle('Forgot password — Fynora');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  useRestoreFocus(loading);
  useFocusOnChange(submitted ? 'sent' : 'form', () => (submitted ? headingRef : emailRef).current?.focus());

  const emailValid = EMAIL_PATTERN.test(email.trim());

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (!emailValid) { setError('Enter a valid email address.'); return; }
    setLoading(true);
    try {
      const res = await authApi.forgotPassword(email.trim());
      setDevLink(res.devResetLink);
      setSubmitted(true);
    } catch (err: any) {
      setError(err.response?.data?.message ?? 'Something went wrong. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell formIsMain>
      <div className="w-full max-w-[400px] mx-auto">
        {submitted ? (
          <>
            <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-bold text-ink mb-1 focus:outline-none">Check your email</h1>
            <p className="text-sm text-muted break-words mb-6">
              If an account exists for <strong className="text-ink">{email.trim()}</strong>, a reset link has been issued.
            </p>
            {devLink && (
              <div className="bg-primary-light border border-primary/20 rounded-lg p-3 mb-4 text-xs">
                <p className="mb-1 font-medium uppercase text-2xs text-primary">No email service configured yet — dev link:</p>
                {/* Plain <a>, not <Link> — devLink is a fully-qualified URL (http://host/reset-password?token=...),
                    and React Router's <Link to> only understands internal SPA paths. Passing an absolute URL to
                    <Link to> resolves it relative to the current route instead of navigating to it, breaking this
                    link every time. */}
                <a href={devLink} className="underline break-all text-primary">{devLink}</a>
              </div>
            )}
            <Link to="/auth" className="block text-center w-full bg-primary hover:bg-primary-dark active:scale-[0.98] transition-transform text-on-primary rounded-lg py-2.5 text-sm font-semibold">Back to sign in</Link>
            <p className="text-sm mt-4 text-center">
              <button type="button" onClick={() => setSubmitted(false)} className="text-primary font-medium">Use a different email</button>
            </p>
          </>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-bold text-ink mb-1 focus:outline-none">Reset your password</h1>
            <p className="text-sm text-muted mb-6">Enter your email. If it belongs to a Fynora account, we'll send a reset link.</p>

            {error && <p role="alert" className="text-danger text-sm mb-4">{error}</p>}

            <label htmlFor="forgot-password-email" className="block text-xs font-medium text-muted mb-1">Email</label>
            <input
              ref={emailRef}
              id="forgot-password-email"
              type="email"
              autoComplete="email"
              required
              readOnly={loading}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setTouched(true)}
              className="w-full border border-border rounded-lg px-3 py-2.5 mb-1 text-sm bg-card text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <p className="text-2xs mb-4 h-3.5">
              {touched && !emailValid && <span className="text-danger">Enter a valid email address.</span>}
            </p>

            <button
              type="submit"
              disabled={loading || !emailValid}
              className="w-full bg-primary hover:bg-primary-dark active:scale-[0.98] transition-transform text-on-primary rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              {loading ? 'Sending…' : 'Send reset link'}
            </button>

            <p className="text-sm mt-4 text-center">
              <Link to="/auth" className="text-primary font-medium">Back to sign in</Link>
            </p>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
