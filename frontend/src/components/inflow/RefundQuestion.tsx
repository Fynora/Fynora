import { useEffect, useRef, useState } from 'react';
import { transactionsApi, type InflowKind, type UnresolvedSender } from '../../api/endpoints';
import { Button, FinoraCard } from '../../design-system';
import { dayMonth } from '../../lib/people';
import type { RefundRow } from '../../lib/refundQuestions';
import { exactRupees } from '../../lib/shareAmount';
import { formatDate } from '../../utils/date';
import { messageOf, WhatWasIt, type Answer } from './WhatWasIt';

/**
 * "Is this a refund for your ₹421 payment on 27 Oct?" -- one payment, answered in one tap. The answer
 * stays here with its Undo; the page keeps this on screen until it is left.
 */
export function RefundQuestion({ row, sender, kinds, onChanged, onMoreChoices }: {
  row: RefundRow;
  sender: UnresolvedSender;
  kinds: InflowKind[];
  /** Something was saved: true for an answer, false when it was undone. */
  onChanged: (answered: boolean) => void;
  onMoreChoices: () => void;
}) {
  const [asking, setAsking] = useState<'refund' | 'what'>('refund');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // a second click lands before the disabled button is drawn
  const line = useRef<HTMLParagraphElement>(null);

  // Follow the user to what replaced the button they pressed, but not when the list first opens.
  const lastAnswer = useRef(answer);
  useEffect(() => {
    if (lastAnswer.current !== answer) line.current?.focus();
    lastAnswer.current = answer;
  }, [answer]);

  const purchase = row.refundSuggestion;
  const boughtOn = purchase.date.slice(0, 4) === row.date.slice(0, 4) ? dayMonth(purchase.date) : formatDate(purchase.date);

  function finish(next: Answer | null) {
    setAnswer(next);
    setAsking('refund');
    onChanged(next !== null);
  }

  async function send(request: () => Promise<unknown>, next: Answer | null, failed: string) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await request();
      finish(next);
    } catch (e: unknown) {
      setError(messageOf(e, failed));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <FinoraCard>
      <div data-testid="refund-question">
        {answer ? (
          <div className="flex items-center justify-between gap-3">
            <p ref={line} tabIndex={-1} role="status" className="text-sm text-ink outline-none">{answer.message}</p>
            <Button size="sm" variant="secondary" loading={saving}
              onClick={() => send(answer.undo, null, "We couldn't undo that choice. Please try again.")}>
              Undo
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <p className="text-sm text-muted break-words">{`${sender.label} sent you ${exactRupees(row.amount)} on ${dayMonth(row.date)}.`}</p>
              {asking === 'refund' && (
                <p ref={line} tabIndex={-1} className="text-sm font-medium text-ink outline-none">
                  {`Is this a refund for your ${exactRupees(purchase.amount)} payment on ${boughtOn}?`}
                </p>
              )}
            </div>
            {asking === 'refund' ? (
              <div className="flex gap-2">
                <Button size="sm" loading={saving}
                  onClick={() => send(() => transactionsApi.linkRefund(row.id, purchase.purchaseTransactionId), {
                    message: `Done. This now cost you ${exactRupees(purchase.costAfter)}.`,
                    undo: () => transactionsApi.unlinkRefund(row.id, true),
                  }, "We couldn't save this choice. Please try again.")}>
                  Yes, refund
                </Button>
                <Button size="sm" variant="secondary" disabled={saving} onClick={() => { setError(null); setAsking('what'); }}>No</Button>
              </div>
            ) : (
              <WhatWasIt transactionId={row.id} kinds={kinds} onDone={finish} onMoreChoices={onMoreChoices} />
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-danger text-sm">{error}</p>}
      </div>
    </FinoraCard>
  );
}
