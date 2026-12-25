import { useEffect, useRef, useState } from 'react';
import { inflowApi, transactionsApi, type InflowKind } from '../../api/endpoints';
import { Button } from '../../design-system';

/** What was saved, in the user's words, and how to take it back. */
export type Answer = { message: string; undo: () => Promise<unknown> };

export function messageOf(e: unknown, fallback: string): string {
  return (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;
}

/**
 * "What was it?" for one payment that is not the refund we guessed. Saves for this payment only, never
 * for every payment from its sender: the user was asked about one.
 */
export function WhatWasIt({ transactionId, kinds, onDone, onMoreChoices, onNotSure }: {
  transactionId: string;
  kinds: InflowKind[];
  onDone: (answer: Answer) => void;
  onMoreChoices: () => void;
  /** Where the payment is already marked as no refund, "Not sure" has nothing left to save. */
  onNotSure?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // a second click lands before the disabled button is drawn
  const heading = useRef<HTMLParagraphElement>(null);

  // The button that opened this is gone, so the keyboard and a screen reader continue here.
  useEffect(() => { heading.current?.focus(); }, []);

  async function save(send: () => Promise<unknown>, answer: Answer) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await send();
      onDone(answer); // stays busy: answered once, and the parent takes this away
    } catch (e: unknown) {
      setError(messageOf(e, "We couldn't save this choice. Please try again."));
      busy.current = false;
      setSaving(false);
    }
  }

  const refund = kinds.find((k) => k.builtIn === 'REFUND');
  const income = kinds.find((k) => k.builtIn === 'INCOME');
  const saveKind = (kind: InflowKind, message: string) => save(
    () => inflowApi.setChoice(transactionId, kind.id, 'ROW'),
    { message, undo: () => inflowApi.clearChoice(transactionId, 'ROW') },
  );

  return (
    <div className="space-y-2">
      <p ref={heading} tabIndex={-1} className="text-sm text-ink outline-none">What was it?</p>
      <div className="flex flex-wrap gap-2">
        {refund && (
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => saveKind(refund, 'Saved as a refund.')}>
            Refund for something else
          </Button>
        )}
        {income && (
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => saveKind(income, 'Saved as income.')}>Income</Button>
        )}
        <Button size="sm" variant="secondary" disabled={saving} onClick={onMoreChoices}>More choices</Button>
        <Button size="sm" variant="secondary" disabled={saving}
          onClick={onNotSure ?? (() => save(() => transactionsApi.unlinkRefund(transactionId), {
            message: 'It stays in this list.', undo: () => transactionsApi.unlinkRefund(transactionId, true),
          }))}>
          Not sure
        </Button>
      </div>
      {error && <p role="alert" className="text-danger text-sm">{error}</p>}
    </div>
  );
}
