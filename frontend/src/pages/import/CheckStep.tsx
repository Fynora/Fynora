import { useEffect, useRef, useState, type Dispatch } from 'react';
import { Link } from 'react-router-dom';
import type { CategoryOption, FreePlanLimitNotice, PreviousImport } from '../../api/endpoints';
import { DiscardReasonPicker } from '../../components/DiscardReasonPicker';
import { GlassPanel } from '../../components/GlassPanel';
import { ConfirmDialog } from '../../design-system';
import type { DiscardReason } from '../../lib/discardReasons';
import { isLikelyMatch } from '../../lib/holderNameMatcher';
import { longMonth } from '../../lib/statementMonths';
import { spanText } from '../../lib/statementTimeline';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Account } from '../../types';
import { formatDate } from '../../utils/date';
import { fieldId } from './AccountFields';
import { CheckSummary } from './CheckSummary';
import { DuplicateQuestions, QUESTIONS_TITLE_ID } from './DuplicateQuestions';
import {
  firstBlocker, holderClaimAvailable, monthOnOffer, openQuestions, shownRows, toAdd, type Blocker, type CheckAction, type CheckState,
} from './importState';
import { dayAndTime, lastFour, payments } from './importText';
import { PaymentList, PAYMENTS_TITLE_ID } from './PaymentList';
import type { SaveStatus } from './useSavedAnswers';

/** What is known about the import being checked, besides the answers. */
export interface CheckedImport {
  /** Null for a statement added again from Statement History: there is nothing to save its answers to. */
  sessionId: string | null;
  previousImport: PreviousImport | null;
  approvedAfterReview: boolean;
  /** How many lines could not be read, for each account. Null when that is not known. */
  unreadLines: (number | null)[];
  keptUntil: string | null;
}

export interface AddAnswers { ownershipAcknowledged: boolean; holderIsMine: boolean }

const LIMIT_ID = 'free-plan-limit';
const seePlus = (className: string) => (
  <Link to="/app/billing" onClick={() => trackNavigation('subscription', 'contextual')} className={className}>See Plus</Link>
);

const COUNTS = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/** "two months" when the file covers whole months, else what is always true. */
function monthsCovered({ coveredFrom, coveredTo }: FreePlanLimitNotice): string {
  const [y1, m1, d1] = coveredFrom.split('-').map(Number);
  const [y2, m2, d2] = coveredTo.split('-').map(Number);
  const whole = d1 === 1 && d2 === new Date(y2, m2, 0).getDate();
  const count = whole ? COUNTS[(y2 - y1) * 12 + m2 - m1 + 1] : undefined;
  return count ? `${count} months` : 'more than one month';
}

function FreePlanNotice({ state, dispatch }: { state: CheckState; dispatch: Dispatch<CheckAction> }) {
  const limit = state.limit!;
  const offer = monthOnOffer(state);
  const name = offer && longMonth(offer.from.slice(0, 7), false);
  if (state.month) {
    const left = state.sections[0].rows.length - shownRows(state, 0).length;
    return (
      <GlassPanel role="status" aria-labelledby={LIMIT_ID} className="import-notice">
        <div>
          <h2 id={LIMIT_ID} className="text-sm font-semibold text-ink">Adding {name} only</h2>
          <p className="text-[13px] text-muted">
            {left > 0 && `The other ${payments(left)} ${left === 1 ? 'is' : 'are'} left out. `}The Free plan adds one month from each statement.
          </p>
        </div>
        <button type="button" className="dash-button tap" onClick={() => dispatch({ type: 'latest-month', on: false })}>Undo</button>
        {seePlus('dash-link tap')}
      </GlassPanel>
    );
  }
  return (
    <GlassPanel aria-labelledby={LIMIT_ID} className="import-notice">
      <div>
        <h2 id={LIMIT_ID} tabIndex={-1} className="text-sm font-semibold text-ink focus:outline-none">This file covers {monthsCovered(limit)}</h2>
        <p className="text-[13px] text-muted">
          {spanText(limit.coveredFrom, limit.coveredTo)}. The Free plan adds one month from each statement.
          {!offer && ' Use a shorter statement, or Plus to add all of this one.'}
          {state.limitOverridden && ' We check your plan when you press Add.'}
        </p>
      </div>
      {offer && <button type="button" className="dash-button tap is-main" onClick={() => dispatch({ type: 'latest-month', on: true })}>Add only {name}</button>}
      {seePlus('dash-button tap')}
      {!state.limitOverridden && (
        <button type="button" className="dash-link tap" onClick={() => dispatch({ type: 'override-limit' })}>I've already upgraded</button>
      )}
    </GlassPanel>
  );
}

/** What each account in the file is called while there is more than one, told apart when two share a name. */
function accountNames(state: CheckState, accounts: Account[] | null): string[] {
  const names = state.sections.map((s, i) => (s.accountChoice === 'existing'
    ? accounts?.find((a) => a.id === s.selectedAccountId)?.name : s.newName.trim()) || `Account ${i + 1}`);
  const ends = state.sections.map((s) => lastFour(s.detectedAccount.accountNumberMasked));
  return names.map((n, i) => {
    const same = names.flatMap((other, at) => (other === n ? [at] : []));
    if (same.length === 1) return n;
    const told = same.every((at) => ends[at] && same.filter((other) => ends[other] === ends[at]).length === 1);
    return told ? `${n} ending ${ends[i]}` : `${n} (${i + 1})`;
  });
}

/** The element that answers what is stopping Add. */
function whereToAnswer({ kind, section }: Blocker): HTMLElement | null {
  const ids: Record<Blocker['kind'], string[]> = {
    month: [LIMIT_ID], duplicates: [QUESTIONS_TITLE_ID], nothing: [PAYMENTS_TITLE_ID], bank: [fieldId(section, 'bank')],
    account: [fieldId(section, 'accept'), fieldId(section, 'account'), fieldId(section, 'retry')], 'amount-owed': [fieldId(section, 'amount-owed')],
  };
  return ids[kind].map((id) => document.getElementById(id)).find((el) => el !== null) ?? null;
}

function blockedBy(blocker: Blocker, state: CheckState, names: string[]): string {
  const where = names.length > 1 ? `, in ${names[blocker.section]}` : '';
  switch (blocker.kind) {
    case 'month': return monthOnOffer(state) ? 'Choose what to add first' : 'This file is longer than the Free plan adds';
    case 'duplicates': return `Answer ${blocker.count} question${blocker.count === 1 ? '' : 's'} first${where}`;
    case 'account': return `Check the account first${where}`;
    case 'bank': return `Choose the bank first${where}`;
    case 'amount-owed': return `Check the amount you owe first${where}`;
    case 'nothing': return 'Tick at least one payment to add';
  }
}

/** Everything read from a statement, to be checked by the person before any of it is added. */
export function CheckStep({ state, accounts, categories, checked, fullName, saveStatus, adding, error, dispatch, onAdd, onLeave, onDiscard, onRetryAccounts, resumed = false }: {
  state: CheckState;
  accounts: Account[] | null;
  categories: CategoryOption[];
  checked: CheckedImport;
  fullName: string | null;
  saveStatus: SaveStatus;
  adding: boolean;
  error: { message: string; plus: boolean } | null;
  dispatch: Dispatch<CheckAction>;
  onAdd: (answers: AddAnswers) => void;
  /** Goes back to choosing a file. This import stays under the unfinished ones. */
  onLeave: () => void;
  onDiscard: (reason: DiscardReason | null) => void;
  onRetryAccounts: () => void;
  /** Opened with answers given before: it starts at the first question still open. */
  resumed?: boolean;
}) {
  const [section, setSection] = useState(() => (resumed ? Math.max(0, state.sections.findIndex((_, i) => openQuestions(state, i) > 0)) : 0));
  const [asking, setAsking] = useState(false);
  // Kept, so that pressing Add again after a failure does not ask a second time.
  const [holder, setHolder] = useState<'mine' | 'theirs' | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [reason, setReason] = useState<DiscardReason | null>(null);
  const [everSaved, setEverSaved] = useState(false);
  useEffect(() => { if (saveStatus === 'saved') setEverSaved(true); }, [saveStatus]);

  const [goToQuestion] = useState(resumed);
  useEffect(() => { if (goToQuestion) document.querySelector<HTMLElement>('[data-open-question]')?.focus(); }, [goToQuestion]);

  const goTo = useRef<Blocker | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!goTo.current) return;
    whereToAnswer(goTo.current)?.focus();
    goTo.current = null;
  });

  const names = accountNames(state, accounts);
  const several = state.sections.length > 1;
  const blocker = firstBlocker(state, accounts);
  const total = toAdd(state).count;
  const printedHolder = several ? null : state.sections[0].detectedAccount.accountHolderName;
  const otherName = !!printedHolder && !!fullName && !isLikelyMatch(printedHolder, fullName);

  function showBlocker(b: Blocker) {
    goTo.current = b;
    setSection(b.section);
    redraw((n) => n + 1);
  }
  function add(answer: 'mine' | 'theirs' | null) {
    if (adding) return;
    if (blocker) { showBlocker(blocker); return; }
    if (otherName && answer === null) { setAsking(true); return; }
    onAdd({
      ownershipAcknowledged: answer !== null,
      holderIsMine: answer === 'mine' || (state.claimHolder && holderClaimAvailable(state, accounts, fullName)),
    });
  }
  const answerName = (answer: 'mine' | 'theirs') => { setAsking(false); setHolder(answer); add(answer); };

  const { previousImport: before, keptUntil } = checked;
  const onlyMonth = state.reimport?.onlyMonth;

  return (
    <>
      {(checked.approvedAfterReview || before) && (
        <GlassPanel aria-label="About this statement" className="import-notice text-sm text-ink">
          <div className="space-y-1">
            {checked.approvedAfterReview && <p data-testid="checked-by-team">Our team has checked this statement. Nothing is added until you add it.</p>}
            {before && (
              <p data-testid="previous-import">
                You already added this file on {formatDate(before.importedAt)}{before.accountName ? ` to ${before.accountName}` : ''}. Payments already in
                Fynora are asked about below. If you add them again, they may count twice.
              </p>
            )}
          </div>
        </GlassPanel>
      )}
      {onlyMonth && (
        <GlassPanel aria-label="One month of this statement" className="import-notice">
          <div>
            <p className="text-sm font-semibold text-ink">Only {longMonth(onlyMonth.from.slice(0, 7), true)} can be added again</p>
            <p className="text-[13px] text-muted">It is the only month you added from this statement. The Free plan adds one month from each statement.</p>
          </div>
          {seePlus('dash-button tap')}
        </GlassPanel>
      )}
      {state.limit && <FreePlanNotice state={state} dispatch={dispatch} />}
      {several && (
        <GlassPanel aria-labelledby="several-accounts">
          <h2 id="several-accounts" className="font-display text-base font-semibold text-ink">This file covers {state.sections.length} accounts</h2>
          <p className="text-[13px] text-muted">Check each one. They are added together.</p>
          <div className="import-seg import-accounts" role="group" aria-label="Account to check">
            {state.sections.map((s, i) => {
              const open = openQuestions(state, i);
              return (
                <button key={i} type="button" aria-pressed={section === i} onClick={() => setSection(i)}>
                  {names[i]}, {s.rows.length.toLocaleString('en-IN')}{open > 0 && ` (${open} to answer)`}
                </button>
              );
            })}
          </div>
        </GlassPanel>
      )}

      <div className="import-check">
        <div className="import-stack">
          <DuplicateQuestions key={`questions-${section}`} state={state} section={section} accounts={accounts ?? []} dispatch={dispatch} />
          <PaymentList key={`payments-${section}`} state={state} section={section} categories={categories} unreadLines={checked.unreadLines[section] ?? null} dispatch={dispatch} />
        </div>
        <CheckSummary key={`summary-${section}`} state={state} section={section} accounts={accounts} fullName={fullName} onRetryAccounts={onRetryAccounts} dispatch={dispatch}>
          <div className="import-go">
            <button type="button" className="import-add-button" aria-disabled={blocker !== null || adding} aria-describedby="add-why" onClick={() => add(holder)}>
              {adding ? 'Adding…' : blocker?.kind === 'month' || total === 0 ? 'Add payments' : `Add ${payments(total)}${several ? ` to ${state.sections.length} accounts` : ''}`}
            </button>
            {blocker
              ? <button type="button" id="add-why" className="import-why" onClick={() => showBlocker(blocker)}>{blockedBy(blocker, state, names)}</button>
              : <p id="add-why" className="text-center text-[13px] text-muted">Nothing is added until you press this.</p>}
            {error && (
              <p role="alert" className="text-center text-[13px] font-medium text-danger">
                {error.message} {error.plus && seePlus('underline underline-offset-2')}
              </p>
            )}
          </div>
          <div className="mt-2 text-center text-[13px] text-muted">
            {checked.sessionId === null ? (
              <p>Your answers aren't saved for a statement you add again. Finish before you leave this page.</p>
            ) : (
              <>
                <p role="status">{saveStatus === 'failed' ? "Not saved yet. We'll keep trying." : ''}</p>
                {saveStatus !== 'failed' && everSaved && <p>{saveStatus === 'saving' ? 'Saving.' : 'Saved.'} Your answers are saved as you go.</p>}
                {keptUntil && <p>Kept until {dayAndTime(keptUntil)}.</p>}
                <button type="button" className="dash-link tap" disabled={adding} onClick={() => setDiscarding(true)}>Discard this import</button>
              </>
            )}
          </div>
        </CheckSummary>
      </div>

      {asking && (
        <ConfirmDialog
          title="Check the account holder's name"
          message={`The name on this statement ("${printedHolder}") is different from your profile name ("${fullName}"). If this is your account, Fynora will save your name on it. If it belongs to someone else, keep the statement's name.`}
          confirmLabel="This is my account" secondaryLabel="Keep the statement's name" cancelLabel="Upload a different statement"
          onConfirm={() => answerName('mine')} onSecondary={() => answerName('theirs')} onCancel={() => { setAsking(false); onLeave(); }}
        />
      )}
      {discarding && !adding && (
        <ConfirmDialog
          title="Discard this import?" message="This clears everything read from this file. You can upload the statement again right after." confirmLabel="Discard" danger
          onConfirm={() => { setDiscarding(false); onDiscard(reason); setReason(null); }}
          onCancel={() => { setDiscarding(false); setReason(null); }}
        >
          <DiscardReasonPicker value={reason} onChange={setReason} />
        </ConfirmDialog>
      )}
    </>
  );
}
