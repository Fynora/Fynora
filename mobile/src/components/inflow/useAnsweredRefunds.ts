import { useState } from 'react';
import type { RefundItem } from '../../lib/refundQuestions';
import type { UnresolvedSender } from '../../types';

/**
 * The refund questions answered on this screen. Each stays, with its Undo, after the list drops it; an
 * undone one is handed back once the list holds that payment again.
 */
export function useAnsweredRefunds(reload: () => Promise<UnresolvedSender[]>) {
  const [answered, setAnswered] = useState<RefundItem[]>([]);
  const forget = (transactionId: string) => setAnswered((a) => a.filter((x) => x.row.id !== transactionId));

  function onAnswered(item: RefundItem, saved: boolean) {
    if (saved) setAnswered((a) => [...a.filter((x) => x.key !== item.key), item]);
    void reload().then((senders) => {
      // Looks for the payment itself: a reload that failed or was replaced returns the older list.
      if (!saved && senders.some((s) => s.rows.some((r) => r.id === item.row.id))) forget(item.row.id);
    });
  }

  return { answered, onAnswered, forget };
}
