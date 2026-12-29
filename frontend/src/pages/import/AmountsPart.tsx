import { useState } from 'react';
import { AlertTriangle, ChevronDown, CircleCheck } from 'lucide-react';
import { flaggedRows } from '../../components/verificationFlags';
import { VerificationPanel } from '../../components/VerificationPanel';
import { formatDate } from '../../utils/date';
import { amountsResult, closingBalances, isDamaged, notesOf, whatAgreed } from './amountsResult';
import type { SectionState } from './importSection';
import { exact } from './importText';

const dayAndMonth = (date: string) => formatDate(date, { day: 'numeric', month: 'long' });

/** Added up in paise, so 0.1 + 0.2 is 0.3. */
const total = (s: SectionState, type: 'INCOME' | 'EXPENSE') =>
  s.rows.reduce((sum, r) => (r.type === type ? sum + Math.round(r.amount * 100) : sum), 0) / 100;

function Figure({ label, value, className = '', last = false }: { label: string; value: string; className?: string; last?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-1 ${last ? 'mt-1 border-t border-ink/30 pt-2.5' : ''}`}>
      <dt className="text-muted">{label}</dt>
      <dd className={`font-medium tabular-nums ${className || 'text-ink'}`}>{value}</dd>
    </div>
  );
}

/** "₹4,100.00 in credit": a card can be owed money, which a bare minus sign hides. */
const due = (n: number) => (n < 0 ? `${exact(-n)} in credit` : exact(n));

/**
 * The figures of the whole statement, as read, and whether they agree with what it prints. They do not
 * change when a payment is unticked. A figure the statement does not print is left out.
 */
export function AmountsPart({ section }: { section: SectionState }) {
  const { detectedAccount: d, verification: v } = section;
  const result = amountsResult(v);
  const damaged = isDamaged(v);
  const mustRead = result === 'look' || damaged;
  // On a phone only: anywhere wider the box is always open (index.css).
  const [open, setOpen] = useState(mustRead);
  const card = d.suggestedAccountType === 'CREDIT_CARD';
  const notes = notesOf(v);
  const balances = closingBalances(v);
  const agrees = result === 'agrees' || result === 'agrees-with-notes';
  const heading = agrees
    ? `Amounts add up${notes.length > 0 ? `, ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}` : ''}`
    : result === 'look' ? 'Look at this first' : 'Amounts in this statement';

  return (
    <div className="import-amounts">
      <button
        type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={`import-amounts-toggle ${result === 'agrees' ? 'text-success' : result === 'look' ? 'text-warning' : 'text-ink'}`}
      >
        {heading}<ChevronDown size={18} aria-hidden="true" className={open ? 'rotate-180' : ''} />
      </button>
      <div className={open ? undefined : 'is-closed'}>
        <dl className="mt-3.5 border-t border-ink/10 pt-3 text-sm">
          {card ? (
            <>
              <Figure label="Spent" value={exact(total(section, 'EXPENSE'))} className="text-danger" />
              <Figure label="Paid back" value={exact(total(section, 'INCOME'))} className="text-success" />
              {d.totalAmountDue != null && <Figure last label="Total due" value={due(d.totalAmountDue)} />}
              {d.paymentDueDate && <Figure label="Pay by" value={dayAndMonth(d.paymentDueDate)} />}
            </>
          ) : (
            <>
              {d.openingBalance != null && (
                <Figure label={d.statementPeriodStart ? `Balance on ${dayAndMonth(d.statementPeriodStart)}` : 'Opening balance'} value={exact(d.openingBalance)} />
              )}
              <Figure label="Money in" value={`+ ${exact(total(section, 'INCOME'))}`} className="text-success" />
              <Figure label="Money out" value={`− ${exact(total(section, 'EXPENSE'))}`} className="text-danger" />
              {d.closingBalance != null && (
                <Figure last label={d.statementPeriodEnd ? `Balance on ${dayAndMonth(d.statementPeriodEnd)}` : 'Closing balance'} value={exact(d.closingBalance)} />
              )}
            </>
          )}
        </dl>
        {agrees && (
          <p className="mt-2 flex gap-2 text-[13px] font-medium text-success">
            <CircleCheck size={16} aria-hidden="true" className="mt-0.5 flex-none" />{whatAgreed(v)}
          </p>
        )}
        {agrees && notes.map((note) => <p key={note} className="mt-2 text-[13px] text-muted">{note}</p>)}
        {result === 'look' && (
          <div className="import-warning" role="note">
            <p className="flex gap-2 font-semibold"><AlertTriangle size={16} aria-hidden="true" className="mt-0.5 flex-none text-warning" />Look at this first</p>
            <p>
              {balances
                ? `The payments we read come to a closing balance of ${exact(balances.expected)}. The statement prints ${exact(balances.printed)}.`
                : "Something we checked doesn't match the statement. Compare it with your statement before you add it."}
            </p>
          </div>
        )}
        {result === 'not-checked' && <p className="mt-2 text-[13px] text-muted">This statement doesn't print enough to check the amounts.</p>}
        {result === 'none' && <p className="mt-2 text-[13px] text-muted">These amounts weren't checked against the statement.</p>}
        {result !== 'none' && (
          <details className="import-checked" open={mustRead}>
            <summary className="dash-link tap">What we checked</summary>
            <VerificationPanel bare verification={v} flagged={flaggedRows(v, section.rows.length)} />
          </details>
        )}
      </div>
    </div>
  );
}
