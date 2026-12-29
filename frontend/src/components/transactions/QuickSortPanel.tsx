import { useState } from 'react';
import { X } from 'lucide-react';
import { AskOnceCard } from '../AskOnceCard';
import { CounterpartyGroupReviewCard } from '../CounterpartyGroupReviewCard';
import { MerchantGroupReviewCard } from '../MerchantGroupReviewCard';
import { QuickSortCard } from '../QuickSortCard';

/** Quick sort under the filters: its questions, and below them every payment that is still waiting. */
export function QuickSortPanel({ waiting, onClose }: { /** Undefined until it is known. */ waiting: number | undefined; onClose: () => void }) {
  const [all, setAll] = useState(false);
  // After the last answer the questions say themselves that they are done. Only a panel that never had one says this.
  const [had, setHad] = useState(false);
  if (!had && waiting) setHad(true);

  return (
    <div className="glass-panel tx-sort">
      <button type="button" aria-label="Close Quick sort" onClick={onClose} className="tx-icon float-right"><X size={18} aria-hidden="true" /></button>
      {waiting === 0 && !had && <p className="p-4 text-sm text-ink">No questions right now.</p>}
      <QuickSortCard />
      <div className="px-4 pb-2">
        <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="dash-link">{all ? 'Hide waiting payments' : 'See all waiting payments'}</button>
      </div>
      {all && (
        <div className="space-y-3 p-4 pt-1">
          <MerchantGroupReviewCard />
          <CounterpartyGroupReviewCard />
          <AskOnceCard />
        </div>
      )}
    </div>
  );
}
