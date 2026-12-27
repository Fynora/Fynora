import { UploadCloud } from 'lucide-react';
import { money } from '../../lib/statementRows';
import { spanText } from '../../lib/statementTimeline';
import { DetailsHeader, Line } from './DetailsHeader';
import type { ChosenGap } from './useStatementPage';

/** Days no statement covers. It never says one is missing: there may have been nothing to import. */
export function GapDetails({ chosen: { gap, group }, previous, next, onImport, onClose }: {
  chosen: ChosenGap; previous: (() => void) | null; next: (() => void) | null; onImport: () => void; onClose?: () => void;
}) {
  // An amount due is not a balance, so a card has none to compare.
  const balances = group.accountType !== 'CREDIT_CARD' && gap.before !== null && gap.after !== null ? { before: gap.before, after: gap.after } : null;
  return (
    <>
      <DetailsHeader title="No statement here" previous={previous} next={next} onClose={onClose}>
        {group.accountName}, {spanText(gap.start, gap.end)}
      </DetailsHeader>
      <p className="mt-3.5 text-sm text-ink">Nothing you imported covers these days, so transactions from those days may not be in your totals.</p>
      {balances && (
        <dl className="mt-4 border-t border-ink/10 pt-2">
          <Line label="Balance before" value={money(balances.before)} />
          <Line label="Balance after" value={money(balances.after)} />
          <Line strong label="Difference" value={money(Math.abs(Math.round((balances.after - balances.before) * 100)) / 100)} />
        </dl>
      )}
      <button type="button" onClick={onImport} className="cover-action is-main mt-4"><UploadCloud size={18} aria-hidden="true" />Import a statement for these days</button>
    </>
  );
}
