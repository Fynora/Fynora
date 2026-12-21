import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { MailCheck, ShieldAlert } from 'lucide-react';
import { emailVerificationApi } from '../api/endpoints';

type Outcome = 'checking' | 'done' | 'otherAccount' | 'failed' | 'incomplete';

/**
 * Opens the email verification link an admin-portal account is sent: when a Super Admin adds the
 * account, and from Settings' "Send the link again". The link works only from the account's own
 * session (AuthService.verifyEmail), so this route sits behind ProtectedRoute, which sends a
 * signed-out admin to sign in and back here. It is open to an admin still setting up their phone
 * or two-step sign-in, so the link is not lost on the way.
 */
export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const token = searchParams.get('token');
  const [outcome, setOutcome] = useState<Outcome>(token ? 'checking' : 'incomplete');
  const [message, setMessage] = useState('');
  const sentRef = useRef(false);

  useEffect(() => {
    // Once per page: the link is spent by its first use.
    if (!token || sentRef.current) return;
    sentRef.current = true;
    emailVerificationApi.verify(token).then(
      (result) => {
        setMessage(result.message);
        setOutcome('done');
        void queryClient.invalidateQueries({ queryKey: ['admin-email-status'] });
      },
      (err: any) => {
        if (!err?.response) {
          setMessage("Couldn't reach Fynora. Check your connection, then open the link again.");
          setOutcome('failed');
          return;
        }
        // 403: the link is for a different account than the one signed in here.
        if (err.response.status === 403) {
          setOutcome('otherAccount');
          return;
        }
        setMessage(err.response.data?.message ?? "This link didn't work. Send a new one from Settings.");
        setOutcome('failed');
      },
    );
  }, [token, queryClient]);

  const heading: Record<Outcome, string> = {
    checking: 'Verifying your email…',
    done: 'Email verified',
    otherAccount: "We couldn't verify your email",
    failed: "We couldn't verify your email",
    incomplete: 'This link is incomplete',
  };

  return (
    <div className="min-h-screen bg-bg flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 justify-center mb-8">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-rose-400 to-[#15171C] flex items-center justify-center">
            <ShieldAlert size={18} className="text-white" strokeWidth={2.5} />
          </div>
          <span className="font-extrabold tracking-wide text-xl text-ink">FYNORA ADMIN</span>
        </div>

        <div className="bg-card border border-border rounded-xl2 shadow-soft p-6">
          <div className="flex items-center gap-2 mb-2">
            <MailCheck size={20} className="text-primary" />
            <h1 className="text-lg font-bold text-ink">{heading[outcome]}</h1>
          </div>

          {outcome === 'checking' && <p className="text-sm text-muted">This takes a moment.</p>}
          {outcome === 'done' && (
            <p className="text-sm text-muted mb-6">
              {message || 'Your email is verified.'} Security emails about this account now reach you.
            </p>
          )}
          {outcome === 'otherAccount' && (
            <p role="alert" className="text-sm text-muted mb-6">
              This link is for a different admin account than the one signed in here. Sign out, sign in
              to the account the email was sent to, then open the link again.
            </p>
          )}
          {outcome === 'failed' && <p role="alert" className="text-sm text-muted mb-6">{message}</p>}
          {outcome === 'incomplete' && (
            <p className="text-sm text-muted mb-6">Open it again from your email, or send a new one from Settings.</p>
          )}

          {outcome !== 'checking' && (
            <button
              type="button"
              onClick={() => void navigate('/')}
              className="w-full bg-primary hover:bg-primary-dark text-on-primary font-semibold rounded-lg py-2.5 text-sm"
            >
              Continue
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
