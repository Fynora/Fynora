import { useEffect, useRef, useState } from 'react';
import { inflowApi, transactionsApi, type InflowKind, type RefundPurchase, type RefundView } from '../api/endpoints';
import { Button } from '../design-system';
import { dayMonth } from '../lib/people';
import { softenCapitals } from '../lib/rowTitle';
import { exactRupees } from '../lib/shareAmount';
import { formatDate } from '../utils/date';
import { messageOf, WhatWasIt, type Answer } from './inflow/WhatWasIt';

/** "11 Oct", with the year when it is not the year of the payment being looked at. */
function when(date: string, beside: string): string {
  return date.slice(0, 4) === beside.slice(0, 4) ? dayMonth(date) : formatDate(date);
}

/**
 * What a payment's details say about a refund: on a purchase, its refunds and what it cost in the end;
 * on a refund, the purchase it was for and "Not this purchase"; after that, that it is not linked.
 */
export function RefundDetails({ transactionId, date, refund, onOpenPurchase, onChanged, onMoreChoices }: {
  transactionId: string;
  /** The date of the payment these details are of. */
  date: string;
  refund: RefundView;
  onOpenPurchase: (purchase: RefundPurchase) => void;
  /** Something was saved. Resolves once `refund` has been read again. */
  onChanged: () => Promise<unknown>;
  /** "More choices": the full "Counts as" picker is the panel's. */
  onMoreChoices: () => void;
}) {
  // The purchase undone here, for Undo. Gone when the panel closes: by then the user may have said
  // what the payment was, and "Counts as" shows and changes that.
  const [undone, setUndone] = useState<RefundPurchase | null>(null);
  const [asking, setAsking] = useState(false);
  const [kinds, setKinds] = useState<InflowKind[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // a second click lands before the disabled button is drawn
  const line = useRef<HTMLParagraphElement>(null);

  async function send(request: () => Promise<unknown>, failed: string, saved: () => void) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await request();
      await onChanged();
      saved();
    } catch (e: unknown) {
      setError(messageOf(e, failed));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  // The button that was pressed is gone, so the keyboard and a screen reader continue on the line that
  // replaced it. WhatWasIt takes the focus itself when it opens.
  const seen = useRef({ undone, answer, asking });
  useEffect(() => {
    const before = seen.current;
    seen.current = { undone, answer, asking };
    if (before.undone !== undone || before.answer !== answer || (before.asking && !asking)) line.current?.focus();
  }, [undone, answer, asking]);

  const askWhat = undone !== null && asking && refund.unlinkedByYou && !refund.lowersSpending;
  useEffect(() => {
    if (!askWhat) return;
    let cancelled = false;
    // Without them the question still offers "More choices" and "Not sure".
    inflowApi.kinds().then((all) => { if (!cancelled) setKinds(all); }).catch(() => {});
    return () => { cancelled = true; };
  }, [askWhat]);

  const refunds = refund.refunds ?? [];
  if (refunds.length > 0) {
    return (
      <div className="space-y-1">
        {refunds.map((r) => (
          <p key={r.id} className="text-sm text-muted tabular-nums">{`Refunded on ${when(r.date, date)}: −${exactRupees(r.amount)}`}</p>
        ))}
        {refund.youPaid != null && (
          <p className="text-sm font-medium text-ink tabular-nums">
            {`${refund.splitBill ? 'After refund' : 'You paid'}: ${exactRupees(refund.youPaid)}`}
          </p>
        )}
      </div>
    );
  }

  const problem = error && <p role="alert" className="text-danger text-sm">{error}</p>;
  const purchase = refund.purchase;
  if (purchase && !undone) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => onOpenPurchase(purchase)}
          className="text-left text-sm font-medium text-ink underline underline-offset-2 break-words hover:text-muted">
          {`Refund for ${softenCapitals(purchase.label)}, ${when(purchase.date, date)}`}
        </button>
        {refund.reason && <p className="text-xs text-muted">{refund.reason}</p>}
        <Button size="sm" variant="secondary" loading={saving}
          onClick={() => send(() => transactionsApi.unlinkRefund(transactionId),
            "We couldn't undo that link. Please try again.", () => { setUndone(purchase); setAsking(true); })}>
          Not this purchase
        </Button>
        {problem}
      </div>
    );
  }
  if (!undone && !refund.unlinkedByYou) return null;

  const undo = answer
    ? () => send(answer.undo, "We couldn't undo that choice. Please try again.", () => { setAnswer(null); setAsking(true); })
    : undone && (() => send(() => transactionsApi.linkRefund(transactionId, undone.id),
      "We couldn't undo that choice. Please try again.", () => { setUndone(null); setAsking(false); }));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p ref={line} tabIndex={-1} role="status" className="text-sm text-ink outline-none">
          {answer ? answer.message : 'Not linked to a purchase'}
        </p>
        {undo && <Button size="sm" variant="secondary" loading={saving} onClick={undo}>Undo</Button>}
      </div>
      {!answer && refund.lowersSpending && (
        <p className="text-xs text-muted">{`It still lowers your ${formatDate(date, { month: 'long' })} spending.`}</p>
      )}
      {askWhat && !answer && (
        <WhatWasIt transactionId={transactionId} kinds={kinds}
          onDone={(next) => { void onChanged(); setAnswer(next); }}
          onNotSure={() => setAsking(false)}
          onMoreChoices={() => { setAsking(false); onMoreChoices(); }} />
      )}
      {problem}
    </div>
  );
}
