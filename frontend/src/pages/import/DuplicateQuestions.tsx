import { useEffect, useRef, useState, type Dispatch } from 'react';
import { Check, Minus } from 'lucide-react';
import { GlassPanel } from '../../components/GlassPanel';
import type { DuplicateDecision } from '../../lib/importReview';
import type { Account, StagedRow } from '../../types';
import { openQuestions, shownRows, type CheckAction, type CheckState } from './importState';
import { day, exact, payments } from './importText';
import { PAYMENTS_TITLE_ID } from './PaymentList';

export const QUESTIONS_TITLE_ID = 'questions-title';

/** Questions on screen at once. The next ones come up as these are answered. */
const OPEN_SHOWN = 10;
/** More answered ones than this are folded away, so the payments below stay in reach. */
const ANSWERED_SHOWN = 10;

function Side({ label, name, amount, income, when }: { label: string; name: string; amount: number; income: boolean; when: string }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 flex items-start justify-between gap-3 text-sm font-semibold text-ink">
        <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        <span className={`flex-none tabular-nums ${income ? 'text-success' : 'text-danger'}`}>{exact(amount)}</span>
      </p>
      <p className="mt-0.5 text-[13px] text-muted">{when}</p>
    </div>
  );
}

function Pair({ row, accounts, onDecide }: { row: StagedRow; accounts: Account[]; onDecide: (d: DuplicateDecision) => void }) {
  const match = row.duplicateMatch!;
  const account = accounts.find((a) => a.id === match.existingAccountId)?.name;
  return (
    <>
      <div className="import-pair">
        <Side label="In this statement" name={row.description} amount={row.amount} income={row.type === 'INCOME'} when={day(row.date)} />
        <Side
          label="Already in Fynora" name={match.existingDescription} amount={match.existingAmount} income={match.existingType === 'INCOME'}
          when={[day(match.existingDate), account].filter(Boolean).join(', ')}
        />
      </div>
      <p className="mt-2.5 text-[13px] text-muted">{match.reason}</p>
      {match.matchCount > 1 && (
        <p className="mt-1 text-[13px] font-medium text-warning">
          You already have {match.matchCount} payments that match this one. If you pay this amount often, it may be a new payment.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="dash-button tap import-answer" onClick={() => onDecide('skip')}>Same payment, leave it out</button>
        <button type="button" className="dash-button tap import-answer" onClick={() => onDecide('import')}>Different payment, add it</button>
      </div>
    </>
  );
}

/** Payments that may already be in Fynora. Nothing is decided for the person: each waits for their answer. */
export function DuplicateQuestions({ state, section, accounts, dispatch }: {
  state: CheckState; section: number; accounts: Account[]; dispatch: Dispatch<CheckAction>;
}) {
  const { rows, review } = state.sections[section];
  const shown = shownRows(state, section);
  const asked = shown.filter((i) => rows[i].duplicateMatch != null);
  const isOpen = (i: number) => review.decisions[i] === 'unresolved';
  const left = openQuestions(state, section);

  // The one just pressed is always on screen, for its Undo and its focus.
  const [last, setLast] = useState<number | null>(null);
  const [unfolded, setUnfolded] = useState(false);

  const items = useRef(new Map<number, HTMLLIElement>());
  // The buttons that were pressed are gone after an answer, so the focus is put where the work goes on.
  const focusFrom = useRef<number | null>(null);
  useEffect(() => {
    if (focusFrom.current === null) return;
    const from = focusFrom.current;
    focusFrom.current = null;
    const open = asked.filter(isOpen);
    const next = open.find((i) => i >= from) ?? open[0];
    (next === undefined ? document.getElementById(PAYMENTS_TITLE_ID) : items.current.get(next))?.focus();
  });
  const act = (from: number, action: CheckAction) => { focusFrom.current = from; setLast(from); dispatch(action); };

  if (asked.length === 0) return null;
  const answered = asked.length - left;
  const folds = answered > ANSWERED_SHOWN;
  const upNow = new Set(asked.filter(isOpen).slice(0, OPEN_SHOWN));
  const onScreen = asked.filter((i) => i === last || (isOpen(i) ? upNow.has(i) : !folds || unfolded));
  const waiting = left - onScreen.filter(isOpen).length;
  const others = shown.length - asked.length;
  const similar = (index: number) => asked.filter((i) => i !== index && isOpen(i) && rows[i].description === rows[index].description).length;

  return (
    <GlassPanel aria-labelledby={QUESTIONS_TITLE_ID} className="import-questions">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={QUESTIONS_TITLE_ID} tabIndex={-1} className="font-display text-base font-semibold text-ink focus:outline-none">
          {left > 0 ? `Already added? ${payments(left)} ${left === 1 ? 'needs' : 'need'} your answer` : 'All answered'}
        </h2>
        {left > 1 && (
          <div className="flex gap-4">
            <button type="button" className="dash-link tap" onClick={() => act(0, { type: 'decide-all', section, decision: 'skip' })}>Leave out all</button>
            <button type="button" className="dash-link tap" onClick={() => act(0, { type: 'decide-all', section, decision: 'import' })}>Add all</button>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">{left > 0 ? `${left} left to answer` : 'Every question is answered'}</p>
      {left > 0 && (
        <p className="mt-1 text-sm text-muted">
          {left === 1 ? 'This looks like a payment you already have.' : 'These look like payments you already have.'}
          {others > 0 && ` The other ${others.toLocaleString('en-IN')} ${others === 1 ? 'is' : 'are'} read and ready.`}
        </p>
      )}
      {folds && (
        <button type="button" className="dash-link tap" aria-expanded={unfolded} onClick={() => setUnfolded((v) => !v)}>
          {unfolded ? 'Hide' : 'Show'} {answered.toLocaleString('en-IN')} answered
        </button>
      )}
      <ul className="mt-3">
        {onScreen.map((i) => (
          <li
            key={i} ref={(el) => { if (el) items.current.set(i, el); else items.current.delete(i); }} tabIndex={-1} data-testid={`duplicate-${i}`} data-open-question={isOpen(i) || undefined}
            aria-label={isOpen(i) ? `${rows[i].description}, ${exact(rows[i].amount)}, needs your answer` : undefined}
            className={`look-row${isOpen(i) ? '' : ' is-answered'}`}
          >
            {isOpen(i) ? (
              <Pair row={rows[i]} accounts={accounts} onDecide={(decision) => act(i, { type: 'decide', section, index: i, decision })} />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <p className="flex min-w-0 flex-1 basis-60 items-start gap-2 text-sm text-ink">
                  {review.decisions[i] === 'skip'
                    ? <Minus size={16} aria-hidden="true" className="mt-0.5 flex-none text-muted" />
                    : <Check size={16} aria-hidden="true" className="mt-0.5 flex-none text-muted" />}
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <strong className="font-semibold">{rows[i].description}</strong>, {exact(rows[i].amount)}:{' '}
                    {review.decisions[i] === 'skip' ? 'already there, left out' : 'will be added'}
                  </span>
                </p>
                <div className="flex gap-4">
                  {similar(i) > 0 && (
                    <button type="button" className="dash-link" onClick={() => act(i, { type: 'apply-to-similar', section, index: i })}>
                      Apply to {similar(i)} similar
                    </button>
                  )}
                  <button
                    type="button" className="dash-link" aria-label={`Undo, ${rows[i].description}, ${exact(rows[i].amount)}`}
                    onClick={() => act(i, { type: 'decide', section, index: i, decision: 'unresolved' })}
                  >
                    Undo
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {waiting > 0 && (
        <p className="mt-1 text-[13px] text-muted">{waiting.toLocaleString('en-IN')} more {waiting === 1 ? 'comes' : 'come'} up as you answer these.</p>
      )}
    </GlassPanel>
  );
}
