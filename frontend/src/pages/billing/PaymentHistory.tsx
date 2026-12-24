import { FinoraCard, Button } from '../../design-system';
import type { BillingHistoryEntry, MySubscription } from '../../api/endpoints';
import { formatDate } from '../../utils/date';
import { money, paymentStatus } from './billingStatus';

export function PaymentHistory({ payments, subscription, failed, onRetry, busyIds, onView, onDownload }: {
  payments: BillingHistoryEntry[];
  subscription: MySubscription;
  /** The list could not be loaded, and there is no earlier copy of it to show. */
  failed: boolean;
  onRetry: () => void;
  busyIds: ReadonlySet<string>;
  onView: (paymentId: string) => void;
  onDownload: (paymentId: string) => void;
}) {
  return (
    <section aria-labelledby="payment-history">
      <h2 id="payment-history" className="text-lg font-bold font-display text-ink mb-3">Payment history</h2>
      <FinoraCard padding="none">
        {failed ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 md:px-5 py-4">
            <p className="text-sm text-muted">We couldn’t load your payments.</p>
            <Button variant="secondary" className="min-h-[44px] !text-sm" onClick={onRetry}>Try again</Button>
          </div>
        ) : payments.length === 0 ? (
          <p className="text-sm text-muted px-4 md:px-5 py-4">Payments show here once Razorpay confirms them.</p>
        ) : (
          <ul className="divide-y divide-border">
            {payments.map((p) => {
              const day = formatDate(p.createdAt);
              const status = paymentStatus(p, subscription, payments);
              // Only a charge that happened has an amount and an invoice. The server stores 0 for a
              // failed or retried renewal, and answers 409 for its invoice. A refunded payment was
              // charged, and its invoice stays the record of that sale.
              const charged = !status.bad;
              return (
                <li
                  key={p.id}
                  className="grid grid-cols-[1fr_auto] md:grid-cols-[1.1fr_.8fr_1.5fr_10rem] items-center gap-x-4 min-h-[60px] px-4 md:px-5 py-2 text-sm"
                >
                  <span className="text-ink">{day}</span>
                  <span className="font-semibold tabular-nums text-ink text-right md:text-left">
                    {charged ? money(p.amount, p.currency) : <><span aria-hidden="true">—</span><span className="sr-only">Not charged</span></>}
                  </span>
                  <span className={status.bad ? 'text-danger' : 'text-muted'}>{status.text}</span>
                  <span className="justify-self-end md:justify-self-start flex -mx-1.5">
                    {charged && ([['View', onView], ['Download', onDownload]] as const).map(([label, act]) => (
                      <button
                        key={label} type="button" aria-label={`${label} invoice, ${day}`}
                        disabled={busyIds.has(p.id)} onClick={() => act(p.id)}
                        className="min-h-[44px] px-1.5 font-medium text-ink underline underline-offset-[3px] disabled:opacity-50"
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </FinoraCard>
    </section>
  );
}
