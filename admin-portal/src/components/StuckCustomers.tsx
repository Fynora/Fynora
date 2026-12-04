import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { adminStuckCustomerApi } from '../api/endpoints';
import { STUCK_CUSTOMERS_KEY, STUCK_LIST_LIMIT, stuckCustomersQuery } from '../lib/stuckCustomersQuery';
import { useAdminAuth } from '../context/AdminAuthContext';
import { importTracePath, layoutIntelligencePath } from '../lib/adminLinks';
import { formatIst } from '../lib/istTime';
import type { StuckCustomer } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { ResendRequestDialog } from './ResendRequestDialog';
import { LoadError } from './LoadError';
import { spanWords } from './LayoutUploadSummary';

/** "3 failed reads of one file, over 47 s". */
export function stuckHeadline(s: StuckCustomer): string {
  const span = spanWords(s.firstFailedAt, s.lastFailedAt);
  return `${s.attempts} failed reads of one file${span ? `, over ${span}` : ''}`;
}

function errorMessage(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
  // Someone else marked it handled, or the customer imported, since this list was loaded.
  if (response?.status === 404) return 'It is no longer open: someone has handled it, or the customer has imported.';
  return response?.data?.message ?? 'That action could not be completed.';
}

function Row({ stuck, canTrace, onHandled, onAskResend }: {
  stuck: StuckCustomer; canTrace: boolean; onHandled: () => void; onAskResend: () => void;
}) {
  return (
    <li className="rounded-lg border border-border p-4 bg-card" data-testid="stuck-row">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted">Customer stuck on an upload</p>
          <p className="text-sm font-semibold text-ink mt-1">{stuckHeadline(stuck)}</p>
        </div>
        {stuck.newAccount && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg text-ink border border-border">New account</span>
        )}
      </div>
      <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
        <div><dt className="inline text-muted">Stuck since: </dt><dd className="inline text-ink">{formatIst(stuck.firstFailedAt)}</dd></div>
        <div><dt className="inline text-muted">Latest try: </dt><dd className="inline text-ink">{formatIst(stuck.lastFailedAt)}</dd></div>
        <div><dt className="inline text-muted">Latest failure: </dt>
          <dd className="inline text-ink">{stuck.lastFailureCode ?? 'not recorded'}</dd></div>
        <div><dt className="inline text-muted">Layout: </dt>
          <dd className="inline text-ink">
            {stuck.layout
              ? <Link to={layoutIntelligencePath(stuck.layout)} className="text-primary underline underline-offset-2">{stuck.layout}</Link>
              : 'none located'}
          </dd></div>
        <div className="sm:col-span-2"><dt className="inline text-muted">Latest upload: </dt>
          <dd className="inline text-ink">
            {canTrace
              ? <Link to={importTracePath(stuck.lastReference)} className="text-primary underline underline-offset-2">{stuck.lastReference}</Link>
              : stuck.lastReference}
          </dd></div>
        {stuck.lastAskedAt && (
          <div className="sm:col-span-2"><dt className="inline text-muted">Asked to resend: </dt>
            <dd className="inline text-ink">{formatIst(stuck.lastAskedAt)}</dd></div>
        )}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={onAskResend}
          className="inline-flex items-center text-sm font-medium text-ink border border-border rounded-lg px-4 py-3 sm:px-3.5 sm:py-2 hover:bg-bg">
          Ask to resend
        </button>
        <button type="button" onClick={onHandled}
          className="inline-flex items-center text-sm font-medium text-ink border border-border rounded-lg px-4 py-3 sm:px-3.5 sm:py-2 hover:bg-bg">
          Handled
        </button>
      </div>
    </li>
  );
}

/**
 * Customers stuck on an upload, under the holds on "Needs a decision": the same file failed to read
 * for them 3 times within 10 minutes, and they have imported nothing since. One leaves the list when
 * the customer imports anything, or when an admin marks it handled (audited). The trace of the
 * latest upload groups every upload of the file. "Ask to resend" emails the customer, from support@,
 * to upload it again and send it for review (StuckCustomerResendService).
 */
export function StuckCustomersSection() {
  const { hasPermission } = useAdminAuth();
  const canTrace = hasPermission('PLATFORM_DIAGNOSTICS_VIEW');
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<StuckCustomer | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [asking, setAsking] = useState<StuckCustomer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, error, isError, isLoading, dataUpdatedAt } = useQuery(stuckCustomersQuery);
  const handled = useMutation({
    mutationFn: (id: string) => adminStuckCustomerApi.markHandled(id),
    onSuccess: () => { setActionError(null); setNotice(null); },
    onError: (e) => setActionError(errorMessage(e)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: STUCK_CUSTOMERS_KEY }); },
  });

  return (
    <section aria-labelledby="stuck-customers-heading" className="space-y-3">
      <div>
        <h2 id="stuck-customers-heading" className="text-base font-semibold text-ink">Customers stuck on an upload</h2>
        <p className="text-sm text-muted">
          The same file failed to read 3 times within 10 minutes, and the customer has imported nothing since.
          Ask the customer to send it to us for review, or mark it handled once someone has dealt with it.
        </p>
      </div>
      {actionError && <p role="alert" className="text-sm text-danger">{actionError}</p>}
      {notice && <p role="status" className="text-sm text-success">{notice}</p>}
      {/* A refresh that failed keeps the last list: say how old it is rather than pass it off as current. */}
      {isError && data && (
        <p className="text-sm text-danger">
          Could not refresh. This list is from {formatIst(new Date(dataUpdatedAt).toISOString())} and may be out of date.
        </p>
      )}
      {data && data.length >= STUCK_LIST_LIMIT && (
        <p className="text-sm text-muted">Showing the {STUCK_LIST_LIMIT} most recent. There may be more.</p>
      )}
      {isLoading
        ? <p className="text-muted text-sm">Loading…</p>
        : !data
          ? <LoadError error={error} what="the customers stuck on an upload" />
          : data.length === 0
            ? <p className="text-sm text-success font-semibold">No customer is stuck on an upload.</p>
            : (
              <ul className="space-y-3">
                {data.map((s) => <Row key={s.id} stuck={s} canTrace={canTrace} onHandled={() => setConfirming(s)}
                  onAskResend={() => { setNotice(null); setActionError(null); setAsking(s); }} />)}
              </ul>
            )}
      {confirming && (
        <ConfirmDialog
          title="Mark this customer handled?"
          message="It leaves this list. If the same file fails to read for them 3 more times within 10 minutes, they come back."
          confirmLabel="Handled"
          busy={handled.isPending}
          onConfirm={() => {
            const id = confirming.id;
            setConfirming(null);
            handled.mutate(id);
          }}
          onCancel={() => setConfirming(null)}
        />
      )}
      {asking && (
        <ResendRequestDialog
          stuck={asking}
          onSent={(sent) => {
            setAsking(null);
            setNotice(sent.markedHandled
              ? 'Email queued for the customer, and marked handled.'
              : 'Email queued for the customer.');
            void queryClient.invalidateQueries({ queryKey: STUCK_CUSTOMERS_KEY });
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </section>
  );
}
