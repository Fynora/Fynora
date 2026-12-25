import { useEffect, useRef, useState } from 'react';
import type { ChoiceScope, InflowKind } from '../../api/endpoints';
import { senderOf, type RefundItem, type ReviewItem } from '../../lib/refundQuestions';
import { RefundQuestion } from './RefundQuestion';
import { UnresolvedSenderRow } from './UnresolvedSenderRow';

/** The list itself, shared by Money Review and the import Done step so the two never ask differently. */
export function ReviewItems({ items, kinds, busy, onApply, onCreateKind, onAnswered }: {
  items: ReviewItem[];
  kinds: InflowKind[];
  busy: boolean;
  /** Resolves true when saved, so the open row closes. */
  onApply: (transactionId: string, kindId: string, scope: ChoiceScope, label: string) => Promise<boolean>;
  onCreateKind: (name: string, countsAsIncome: boolean) => Promise<InflowKind>;
  onAnswered: (item: RefundItem, answered: boolean) => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // "More choices" swaps the question for the full picker: carry the focus across.
  const openedFromQuestion = openKey?.startsWith('refund-') ? openKey : null;
  useEffect(() => {
    if (openedFromQuestion) list.current?.querySelector<HTMLElement>(`[data-item="${openedFromQuestion}"] button`)?.focus();
  }, [openedFromQuestion]);

  return (
    <div ref={list} className="space-y-4">
      {items.map((item) => (
        <div key={item.key} data-item={item.key}>
          {item.kind === 'refund' && openKey !== item.key ? (
            <RefundQuestion row={item.row} sender={item.sender} kinds={kinds}
              onChanged={(answered) => onAnswered(item, answered)} onMoreChoices={() => setOpenKey(item.key)} />
          ) : (
            <UnresolvedSenderRow
              sender={item.kind === 'refund' ? senderOf(item.sender, [item.row]) : item.sender}
              kinds={kinds}
              open={openKey === item.key}
              onToggle={() => setOpenKey(openKey === item.key ? null : item.key)}
              busy={busy}
              onApply={(...choice) => { void onApply(...choice).then((saved) => { if (saved) setOpenKey(null); }); }}
              onCreateKind={onCreateKind}
            />
          )}
        </div>
      ))}
    </div>
  );
}
