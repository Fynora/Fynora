import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { adminStuckCustomerApi } from '../api/endpoints';
import { formatIst } from '../lib/istTime';
import type { ResendBlocked, ResendSent, StuckCustomer } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

const MIN_REASON = 15;
const MAX_REASON = 500;

/** The server's own refusal words (StuckCustomerResendService.refusal), shown before a send is tried. */
export const BLOCKED_TEXT: Record<ResendBlocked, string> = {
  NOT_REACHABLE: "This customer can't be emailed: the account isn't an active customer account.",
  EMAIL_UNVERIFIED: "This customer hasn't verified their email address, so it may not be theirs. No email is sent to an unverified address.",
  EMAILS_OFF: 'This customer has turned off statement emails, so no email was sent.',
  RECENTLY_ASKED: 'This customer was already asked to resend this statement, or another of the same layout, in the last 7 days.',
};

function errorText(err: unknown): string {
  const response = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
  if (response?.status === 404) return 'It is no longer open: someone has handled it, or the customer has imported.';
  if (response?.status === 503 && !response.data?.message) return 'The server is busy. Try again in a minute.';
  return response?.data?.message ?? 'The email could not be sent. Nothing was sent; try again.';
}

/**
 * "Ask to resend" on a stuck customer: shows the email exactly as the customer would get it (their
 * first name is never shown here), then takes a reason for the team and sends it from support@.
 * The server refuses a customer who cannot be emailed, has not verified their email address, has
 * switched statement emails off, or was asked about this file or layout in the last 7 days; the
 * preview says so up front and the send button stays off. A failure keeps the dialog open with
 * the reason still typed.
 */
export function ResendRequestDialog({ stuck, onSent, onClose }: {
  stuck: StuckCustomer;
  onSent: (sent: ResendSent) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [markHandled, setMarkHandled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ['admin', 'stuck-customers', stuck.id, 'resend-preview'],
    queryFn: () => adminStuckCustomerApi.resendPreview(stuck.id),
    // Whether it can be sent is decided now, not from a cached answer.
    gcTime: 0,
    staleTime: 0,
    // A refusal (403, 404) will not change on a second try; a server error may.
    retry: (failures, err) => failures < 1 && ((err as { response?: { status?: number } })?.response?.status ?? 500) >= 500,
  });
  const trimmed = reason.trim();
  const reasonOk = trimmed.length >= MIN_REASON && trimmed.length <= MAX_REASON;
  const data = preview.data;
  const blocked = data?.blocked ?? null;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      onSent(await adminStuckCustomerApi.requestResend(stuck.id, trimmed, markHandled));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title="Ask the customer to resend?"
      message="This email goes to the customer from support@, so a reply reaches the team. The reason is kept for the team and never sent."
      confirmLabel="Send email"
      confirmDisabled={!data || blocked !== null || !reasonOk}
      busy={busy}
      onConfirm={() => void send()}
      onCancel={onClose}
    >
      {preview.isLoading && <p className="text-sm text-muted">Loading the email…</p>}
      {!data && preview.isError && <p role="alert" className="text-sm text-danger">{errorText(preview.error)}</p>}
      {data && (
        <div className="space-y-3">
          {blocked && (
            <p role="alert" className="text-sm text-danger">
              {BLOCKED_TEXT[blocked]}
              {data.lastAskedAt && ` Last asked ${formatIst(data.lastAskedAt)}.`}
            </p>
          )}
          <div
            data-testid="resend-email-preview"
            // Scrolls, so it takes keyboard focus: arrow keys can then read the whole email.
            tabIndex={0}
            role="region"
            aria-label="The email as the customer gets it"
            className="max-h-64 overflow-y-auto rounded-lg border border-border bg-bg p-3 text-xs text-ink space-y-2"
          >
            <p className="font-semibold">{data.email.subject}</p>
            <p>{data.email.greeting}</p>
            {data.email.intro.map((p) => <p key={p}>{p}</p>)}
            <ol className="list-decimal pl-5 space-y-1">
              {data.email.steps.map((s) => <li key={s}>{s}</li>)}
            </ol>
            <p className="text-muted">[Open Import button]</p>
            {data.email.after.map((p) => <p key={p}>{p}</p>)}
            <p>{data.email.signOff}</p>
          </div>
          {!blocked && (
            <div className="space-y-1">
              <label htmlFor="resend-reason" className="text-xs font-medium text-ink">Reason</label>
              <textarea
                id="resend-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={MAX_REASON + 50}
                rows={3}
                placeholder="e.g. Password-protected PDF the reader could not open, 3 tries"
                className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-ink"
              />
              <p className={`text-xs ${trimmed.length > MAX_REASON ? 'text-danger' : 'text-muted'}`}>
                {trimmed.length} / {MAX_REASON}
              </p>
              <label className="flex items-center gap-2 text-xs text-ink">
                <input type="checkbox" checked={markHandled} onChange={(e) => setMarkHandled(e.target.checked)} />
                Also mark it handled
              </label>
            </div>
          )}
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </div>
      )}
    </ConfirmDialog>
  );
}
