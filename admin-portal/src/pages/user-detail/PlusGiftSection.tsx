import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gift, Mail } from 'lucide-react';
import { adminPlusGiftApi } from '../../api/endpoints';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useNotify } from '../../context/NotificationContext';
import { withSep } from '../../lib/withSep';
import type { PlusGiftState } from '../../types';

/** The gift's length choices -- the backend allows 1 to 12 (PlusGiftService.MIN_MONTHS/MAX_MONTHS). */
export const GIFT_MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

function serverMessage(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { message?: string } } } | null)?.response?.data?.message ?? fallback;
}

/** "5 Mar 2027", in India time -- the same day the customer's email names. */
export function giftDate(iso: string): string {
  return withSep(new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  }));
}

/** The same end date the server sets (PlusGiftService.endOf, Java's plusMonths): that many
 *  calendar months on, India time, a day that month lacks falling back to its last day
 *  (31 Jan + 1 month = 28 Feb). Only for the confirmation text; the server's own date is what is
 *  shown once given. */
export function expectedEnd(months: number, from: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(from);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const total = part('month') - 1 + months;
  const year = part('year') + Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(part('day'), lastDay);
  // Noon UTC is the same calendar day in India.
  return giftDate(new Date(Date.UTC(year, month, day, 12)).toISOString());
}

/**
 * Admin "Gift Plus": gives one customer free Plus for the months the admin picks, ending on its
 * own, then (a separate decision) emails them about it. Shown to SUBSCRIPTION_MANAGEMENT_VIEW;
 * the buttons need SUBSCRIPTION_MANAGEMENT_MANAGE, as the server does.
 */
export function PlusGiftSection({ userId, canManage }: { userId: string; canManage: boolean }) {
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [months, setMonths] = useState(3);
  const [reason, setReason] = useState('');
  const [confirmGrant, setConfirmGrant] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);

  const { data: gift, isLoading, isError } = useQuery<PlusGiftState>({
    queryKey: ['admin-plus-gift', userId],
    queryFn: () => adminPlusGiftApi.get(userId),
  });

  function refresh(state: PlusGiftState) {
    queryClient.setQueryData(['admin-plus-gift', userId], state);
    void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-subscriptions'] });
    // The gift and its email each write an audit row this page's audit list shows.
    void queryClient.invalidateQueries({ queryKey: ['admin-user-audit', userId] });
  }

  const grantMutation = useMutation({
    mutationFn: () => adminPlusGiftApi.grant(userId, months, reason.trim()),
    onSuccess: (state) => {
      setConfirmGrant(false);
      setReason('');
      refresh(state);
      notify.success(`Plus gifted until ${state.endsAt ? giftDate(state.endsAt) : '—'}.`);
    },
    onError: (err) => { setConfirmGrant(false); notify.error(serverMessage(err, 'Could not give the gift.')); },
  });

  const emailMutation = useMutation({
    mutationFn: () => adminPlusGiftApi.sendEmail(userId),
    onSuccess: (state) => { setConfirmEmail(false); refresh(state); notify.success('Gift email sent.'); },
    onError: (err) => { setConfirmEmail(false); notify.error(serverMessage(err, 'Could not send the email.')); },
  });

  const running = gift?.running === true;
  const canGive = canManage && gift != null && gift.blockedReason === null;
  const canEmail = canManage && running && gift?.emailSentAt == null;

  return (
    <div className="bg-card border border-border rounded-xl2 shadow-card p-6">
      <div className="flex items-center gap-2 mb-3">
        <Gift size={15} className="text-primary" />
        <h3 className="text-sm font-semibold text-ink">Gift Plus</h3>
      </div>

      {isLoading && <p className="text-sm text-muted">Loading…</p>}
      {isError && !gift && <p className="text-sm text-danger" role="alert">Could not load this customer's gift.</p>}

      {gift && (
        <div className="space-y-4">
          {gift.giftId && gift.endsAt && (
            <dl className="space-y-1.5 text-sm" data-testid="plus-gift-current">
              <div className="flex justify-between">
                <dt className="text-muted">{running ? 'Plus gift running' : 'Last gift'}</dt>
                <dd className="text-ink font-medium">
                  {gift.startedAt ? giftDate(gift.startedAt) : '—'} to {giftDate(gift.endsAt)}
                  {!running && ' (ended)'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Gift email</dt>
                <dd className="text-ink font-medium">
                  {gift.emailSentAt ? `Sent ${giftDate(gift.emailSentAt)}` : 'Not sent'}
                </dd>
              </div>
            </dl>
          )}

          {canEmail && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary"
              disabled={emailMutation.isPending}
              onClick={() => setConfirmEmail(true)}
            >
              <Mail size={15} /> Send gift email
            </button>
          )}

          {gift.blockedReason && !running && (
            <p className="text-sm text-muted">{gift.blockedReason}</p>
          )}

          {canGive && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm text-muted">
                Months
                <select
                  aria-label="Months of Plus"
                  className="block mt-1 rounded-lg border border-border bg-card px-3 py-2 text-sm text-ink"
                  value={months}
                  onChange={(e) => setMonths(Number(e.target.value))}
                >
                  {GIFT_MONTH_OPTIONS.map((m) => (
                    <option key={m} value={m}>{m} {m === 1 ? 'month' : 'months'}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-muted flex-1 min-w-[200px]">
                Reason (admin only)
                <input
                  aria-label="Reason"
                  className="block w-full mt-1 rounded-lg border border-border bg-card px-3 py-2 text-sm text-ink"
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. early customer thank-you"
                />
              </label>
              <button
                type="button"
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
                disabled={reason.trim() === '' || grantMutation.isPending}
                onClick={() => setConfirmGrant(true)}
              >
                Gift Plus
              </button>
            </div>
          )}
        </div>
      )}

      {confirmGrant && (
        <ConfirmDialog
          title="Gift Plus?"
          message={`This customer gets Plus free for ${months} ${months === 1 ? 'month' : 'months'}, starting now and ending on its own around ${expectedEnd(months)}. Their phone gets a push notification now (unless they turned those off); no email is sent until you choose to send one.`}
          confirmLabel="Gift Plus"
          busy={grantMutation.isPending}
          onConfirm={() => grantMutation.mutate()}
          onCancel={() => setConfirmGrant(false)}
        />
      )}

      {confirmEmail && gift?.endsAt && (
        <ConfirmDialog
          title="Send the gift email?"
          message={`Emails this customer that they have Plus free until ${giftDate(gift.endsAt)}. It can only be sent once.`}
          confirmLabel="Send email"
          busy={emailMutation.isPending}
          onConfirm={() => emailMutation.mutate()}
          onCancel={() => setConfirmEmail(false)}
        />
      )}
    </div>
  );
}
