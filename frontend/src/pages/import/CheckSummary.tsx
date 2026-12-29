import { useEffect, useId, useState, type Dispatch, type ReactNode } from 'react';
import { AmountOwedQuestion } from '../../components/AmountOwedQuestion';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import { accountConflict, matchExistingAccount } from '../../lib/accountMatch';
import { bankSourceOf } from '../../lib/importBank';
import { spanText } from '../../lib/statementTimeline';
import type { Account, BankInfo } from '../../types';
import { AccountFields, fieldId } from './AccountFields';
import { AmountsPart } from './AmountsPart';
import { openingIsEstimated, sectionAsksAmountOwed } from './importSection';
import { holderClaimAvailable, shownRows, toAdd, type CheckAction, type CheckState } from './importState';
import { exact, lastFour, payments } from './importText';

const bankName = (bank: BankInfo | undefined) => (bank && bank.id !== 'OTHER' ? bank.officialName : null);

/** "HDFC Bank ending 4821", from whatever of the two is known. */
function described(name: string | null | undefined, number: string | null | undefined): string {
  const four = lastFour(number);
  if (!four) return name ?? 'another account';
  return name ? `${name} ending ${four}` : `an account ending ${four}`;
}

/** Beside the payments: the account they go to, whether the amounts add up, and what Add would add. */
export function CheckSummary({ state, section, accounts, fullName, onRetryAccounts, dispatch, children }: {
  state: CheckState;
  section: number;
  /** Null when they could not be loaded. */
  accounts: Account[] | null;
  fullName: string | null;
  onRetryAccounts: () => void;
  dispatch: Dispatch<CheckAction>;
  /** The Add button. */
  children: ReactNode;
}) {
  const s = state.sections[section];
  const d = s.detectedAccount;
  const { reimport } = state;
  const existing = s.accountChoice === 'existing';
  const chosen = existing ? accounts?.find((a) => a.id === s.selectedAccountId) : undefined;
  const match = accounts && !reimport ? matchExistingAccount(d, accounts) : null;
  const conflict = chosen && !reimport ? accountConflict(d, chosen) : null;

  // Opens by itself when something inside must be answered or was not certain, and never closes by itself.
  const mustChoose = !reimport && accounts !== null && (existing ? !chosen : s.newBankId === '');
  const uncertain = d.productNeedsReview || d.detectedProduct === 'UNKNOWN' || openingIsEstimated(s);
  const showIt = mustChoose || (!reimport && accounts !== null && !existing && uncertain && !s.accountChosen);
  const [opened, setOpen] = useState(showIt);
  useEffect(() => { if (showIt) setOpen(true); }, [showIt]);
  const open = opened || mustChoose;

  const name = reimport ? reimport.accountName : existing ? chosen?.name ?? 'Choose an account' : s.newName.trim() || 'New account';
  const bank = existing ? chosen?.bank : s.newBankId === d.bank.id ? d.bank : undefined;
  const month = state.month;
  const from = month?.from ?? d.statementPeriodStart;
  const to = month?.to ?? d.statementPeriodEnd;
  const adding = toAdd(state, section);
  const all = shownRows(state, section).length;
  const asksOwed = !reimport && accounts !== null && sectionAsksAmountOwed(s, accounts);
  const claimId = useId();
  const claim = accounts !== null && holderClaimAvailable(state, accounts, fullName) ? fullName : null;

  return (
    <GlassPanel aria-label="Summary" className="import-summary">
      <div className="flex items-center gap-3">
        {bank && <BankLogo bank={bank} size={36} />}
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{name}</h2>
          <p className="text-[13px] text-muted">{[!existing && 'New account', from && to && spanText(from, to)].filter(Boolean).join(', ')}</p>
        </div>
        {!reimport && accounts && !mustChoose && (
          <button
            type="button" className="dash-link tap" aria-expanded={open} aria-label={open ? 'Close the account details' : 'Change the account'}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Close' : 'Change'}
          </button>
        )}
      </div>
      {reimport && (
        <p className="mt-2 text-[13px] text-muted">
          You are adding this statement again, into the account it was first added to. We checked it against the payments already in all your accounts.
        </p>
      )}
      {accounts === null && !reimport && (
        <div className="import-warning" role="alert">
          <p>We couldn't load your accounts, so this statement can't be placed yet.</p>
          <button type="button" id={fieldId(section, 'retry')} className="dash-link tap justify-self-start" onClick={onRetryAccounts}>Try again</button>
        </div>
      )}

      {conflict && chosen ? (
        <div className="import-warning" role="alert">
          <p>
            <strong className="font-semibold">This statement is from {described(bankSourceOf(d) === 'FILE' ? bankName(d.bank) : null, d.accountNumberMasked)}.</strong>{' '}
            You chose {described(conflict.on === 'bank' ? bankName(chosen.bank) ?? chosen.name : chosen.name, chosen.accountNumberMasked)}.
          </p>
          {match && match.id !== chosen.id && (
            <button type="button" className="dash-link tap justify-self-start" onClick={() => dispatch({ type: 'choose-account', section, accountId: match.id })}>
              Use {match.name}
            </button>
          )}
          <label className="flex min-h-[44px] items-center gap-2.5">
            <input
              id={fieldId(section, 'accept')} type="checkbox" className="import-box" checked={s.differentAccountAccepted === chosen.id}
              onChange={(e) => dispatch({ type: 'accept-different', section, accepted: e.target.checked })}
            />
            Add it to {chosen.name} anyway
          </label>
        </div>
      ) : !existing && match ? (
        <div className="import-warning">
          <p>You already have {described(match.name, match.accountNumberMasked)}, which this statement matches.</p>
          <button type="button" className="dash-link tap justify-self-start" onClick={() => dispatch({ type: 'choose-account', section, accountId: match.id })}>
            Use {match.name}
          </button>
        </div>
      ) : null}

      {open && !reimport && accounts && (
        <AccountFields state={state} section={section} accounts={accounts} dispatch={dispatch} />
      )}

      {claim && (
        <label htmlFor={claimId} className="mt-3.5 flex min-h-[44px] items-start gap-2.5 text-sm text-ink">
          <input
            id={claimId} type="checkbox" className="import-box" checked={state.claimHolder}
            onChange={(e) => dispatch({ type: 'claim-holder', on: e.target.checked })}
          />
          <span>
            This is my account. Save my name ({claim}) as the account holder.
            <span className="block text-[13px] text-muted">We couldn't read the account holder's name from this statement.</span>
          </span>
        </label>
      )}

      <AmountsPart section={s} />

      {asksOwed && (
        <div className="mt-3.5">
          <AmountOwedQuestion
            idPrefix={`import-${section}`} value={s.amountOwed} skipped={s.amountOwedSkipped}
            onChange={(amountOwed) => dispatch({ type: 'edit', section, patch: { amountOwed } })}
            onSkip={() => dispatch({ type: 'edit', section, patch: { amountOwedSkipped: true } })}
            onUndoSkip={() => dispatch({ type: 'edit', section, patch: { amountOwedSkipped: false } })}
          />
        </div>
      )}

      <p data-testid="adding" className="mt-3.5 border-t border-ink/10 pt-3 text-[13px] tabular-nums text-ink">
        <strong className="font-semibold">You're adding {payments(adding.count)}</strong>
        {adding.count < all && ` of ${all.toLocaleString('en-IN')}`}
        {adding.count > 0 && ': '}
        {adding.out > 0 && <><span className="text-danger">{exact(adding.out)}</span> out</>}
        {adding.out > 0 && adding.in > 0 && ', '}
        {adding.in > 0 && <><span className="text-success">{exact(adding.in)}</span> in</>}.
      </p>
      {children}
    </GlassPanel>
  );
}
