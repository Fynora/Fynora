import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, Mail } from 'lucide-react';
import { emailVerificationApi, userApi } from '../api/endpoints';
import { useNotify } from '../context/NotificationContext';

/**
 * The signed-in admin's own email address and whether it is verified. Security emails about the
 * account (two-step turned on or off) go only to a verified address, and an admin added from the
 * Admins page starts unverified, so this says so and can send the link again. Rendered beside
 * MfaSection, outside Settings' SYSTEM_SETTINGS gate: it is the admin's own account.
 */
export function EmailSection() {
  const notify = useNotify();
  const status = useQuery({ queryKey: ['admin-email-status'], queryFn: () => userApi.get() });

  const resend = useMutation({
    mutationFn: () => emailVerificationApi.resend(),
    onSuccess: (result) => {
      if (result.alreadyVerified) {
        void status.refetch();
        notify.success('Your email is already verified.');
        return;
      }
      notify.success('We sent a new link. Open it in this browser while you are signed in.');
    },
    onError: (err: any) => notify.error(err?.response?.data?.message ?? "The link couldn't be sent. Try again."),
  });

  const data = status.data;

  return (
    <div className="bg-card border border-border rounded-xl2 shadow-card p-6 space-y-4">
      <div className="flex items-center gap-2.5">
        <Mail size={18} className="text-primary" />
        <h3 className="font-semibold text-ink">Email</h3>
      </div>
      {status.isLoading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : !data ? (
        <p className="text-sm text-danger">Could not load your email address. Please try again.</p>
      ) : (
        <>
          <p className="text-sm text-ink">
            {data.email}
            <span className={`ml-2 text-[11px] font-semibold rounded-full px-2 py-0.5 ${data.emailVerified ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger'}`}>
              {data.emailVerified ? 'Verified' : 'Not verified'}
            </span>
          </p>
          {!data.emailVerified && (
            <>
              <p className="text-sm text-muted">
                Security emails about this account, such as two-step sign-in being turned off, are sent
                only to a verified address. Open the link we emailed you in this browser while signed in.
              </p>
              <button
                type="button"
                onClick={() => resend.mutate()}
                disabled={resend.isPending}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-ink border border-border rounded-lg px-3.5 py-2 hover:bg-bg disabled:opacity-50"
              >
                {resend.isPending && <Loader2 size={14} className="animate-spin" />}
                Send the link again
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
