import { useId, useState, type Dispatch, type ReactNode } from 'react';
import { BankPicker } from '../../components/BankPicker';
import { MaskedAccountNumber } from '../../components/MaskedAccountNumber';
import { sameBankAccounts } from '../../lib/accountMatch';
import { bankHint, bankSourceOf } from '../../lib/importBank';
import type { Account, DetectedAccountInfo } from '../../types';
import { formatDate } from '../../utils/date';
import type { SectionState } from './importSection';
import type { CheckAction, CheckState, SectionEdit } from './importState';
import { exact, productLabel } from './importText';

/** Where each question of a section is, so the Add button can take the person to it. */
export const fieldId = (section: number, field: string) => `import-${section}-${field}`;

/** The longest text the server keeps with the saved answers. */
const LONGEST = 200;

/**
 * What the statement is, and how sure that is. A type that was read and confirmed is one line. Anything
 * else is asked, with the evidence on demand, because a wrong type puts wrong figures in net worth.
 */
function ProductNotice({ detected }: { detected: DetectedAccountInfo }) {
  const [shown, setShown] = useState(false);
  const name = <strong className="font-semibold text-ink">{productLabel(detected.detectedProduct)}</strong>;
  if (!detected.productNeedsReview && detected.detectedProduct !== 'UNKNOWN') {
    return <p className="text-[13px] text-muted">This looks like a {name}.</p>;
  }
  return (
    <div className="import-warning !mt-0">
      <p>
        {detected.detectedProduct === 'UNKNOWN'
          ? "We couldn't tell the account type from this statement."
          : <>This looks like a {name}, but we couldn't confirm it from the statement.</>}
        {' '}Pick the right type below.
      </p>
      {detected.productEvidence?.length > 0 && (
        <>
          <button type="button" className="dash-link tap justify-self-start" aria-expanded={shown} onClick={() => setShown((v) => !v)}>
            {shown ? 'Hide' : 'Why?'}
          </button>
          {shown && <ul className="ml-4 list-disc space-y-0.5 text-muted">{detected.productEvidence.map((line, i) => <li key={i}>{line}</li>)}</ul>}
        </>
      )}
    </div>
  );
}

function Field({ id, label, note, children }: { id: string; label: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] text-muted">{label}</label>
      {children}
      {note && <p className="mt-1 text-[13px] text-muted">{note}</p>}
    </div>
  );
}

const Printed = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-wrap justify-between gap-x-3">
    <dt className="text-muted">{label}</dt><dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
  </div>
);

function NewAccount({ state, section, s, accounts, dispatch }: {
  state: CheckState; section: number; s: SectionState; accounts: Account[]; dispatch: Dispatch<CheckAction>;
}) {
  const d = s.detectedAccount;
  const id = (field: string) => fieldId(section, field);
  const edit = (patch: SectionEdit) => dispatch({ type: 'edit', section, patch });
  const source = bankSourceOf(d);
  // It says where a filled-in bank came from, so it goes once another one is picked.
  const hint = s.newBankId === d.bank.id ? bankHint(source) : null;
  const sameBank = sameBankAccounts(s.newBankId, s.newType, accounts, d.accountNumberMasked);
  const { month, limit } = state;
  // What the month alone records in place of the whole statement's figures. The server works these out.
  const monthOpening = month ? limit?.latestMonthOpeningBalance ?? null : null;
  const monthClosing = month ? limit?.latestMonthClosingBalance ?? null : null;
  const estimated = d.openingBalance == null && s.newType === 'CREDIT_CARD' && d.totalAmountDue != null;

  return (
    <>
      <ProductNotice detected={d} />
      <div>
        <label htmlFor={id('bank')} className="mb-1 block text-[13px] text-muted">Bank</label>
        <BankPicker
          id={id('bank')} value={s.newBankId} includeBanks={source !== 'NONE' ? [d.bank] : []}
          onChange={(bankId, bank) => dispatch({ type: 'bank', section, bankId, bank })}
          describedBy={hint || s.newBankId === '' ? id('bank-note') : undefined}
        />
        {hint && <p id={id('bank-note')} className="mt-1 text-[13px] text-muted">{hint}</p>}
        {!hint && s.newBankId === '' && (
          <p id={id('bank-note')} className="mt-1 text-[13px] text-muted">
            We couldn't tell which bank this statement is from. Choose it, or Other bank, so the account isn't labelled wrongly.
          </p>
        )}
        {sameBank.length > 0 && (
          <p className="mt-1 text-[13px] text-ink">
            {sameBank.length === 1 ? `You already have ${sameBank[0].name} at this bank. ` : `You already have ${sameBank.length} accounts of this type at this bank. `}
            <button
              type="button" className="dash-link tap"
              onClick={() => dispatch({ type: 'choose-account', section, accountId: sameBank.length === 1 ? sameBank[0].id : '' })}
            >
              {sameBank.length === 1 ? 'Add to it instead' : 'Choose one instead'}
            </button>
          </p>
        )}
      </div>
      <Field id={id('name')} label="Account name">
        <input id={id('name')} className="import-field" maxLength={LONGEST} value={s.newName} onChange={(e) => edit({ newName: e.target.value })} />
      </Field>
      <Field id={id('type')} label="Account type">
        <select id={id('type')} className="import-field" value={s.newType} onChange={(e) => edit({ newType: e.target.value as Account['accountType'] })}>
          <option value="SAVINGS">Savings</option>
          <option value="CREDIT_CARD">Credit card</option>
          <option value="WALLET">Wallet</option>
          <option value="INVESTMENT">Investment</option>
        </select>
      </Field>
      {month && monthOpening !== null ? (
        <Field id={id('opening')} label={`Opening balance on ${formatDate(month.from)} (from the statement)`}>
          <input id={id('opening')} className="import-field" value={exact(monthOpening)} readOnly />
        </Field>
      ) : (
        <Field
          id={id('opening')}
          label={`${month ? 'Opening balance at the start of the statement' : 'Opening balance'}${
            d.openingBalance != null ? ' (from the statement)' : estimated ? ' (worked out from the total due)' : ''}`}
          note={(month || estimated) && (
            <>
              {month && `Fynora carries it forward to ${formatDate(month.from)} using the statement's earlier payments. `}
              {estimated && `We couldn't read or check the previous balance, so we worked it out from the total amount due (${exact(d.totalAmountDue!)}) minus these payments. Check it against your statement.`}
            </>
          )}
        >
          <input id={id('opening')} type="number" step="any" className="import-field" value={s.newOpeningBalance} onChange={(e) => edit({ newOpeningBalance: e.target.value })} />
        </Field>
      )}
      {s.newType === 'CREDIT_CARD' && (
        <>
          <Field id={id('limit')} label="Credit limit">
            <input id={id('limit')} type="number" step="any" className="import-field" value={s.newCreditLimit} onChange={(e) => edit({ newCreditLimit: e.target.value })} />
          </Field>
          <Field id={id('due')} label="Payment due date">
            <input id={id('due')} type="date" className="import-field" value={s.newDueDate} onChange={(e) => edit({ newDueDate: e.target.value })} />
          </Field>
        </>
      )}
      <dl className="space-y-1.5 text-[13px] empty:hidden">
        {monthClosing !== null && <Printed label={`Closing balance on ${formatDate(month!.to)}`}>{exact(monthClosing)}</Printed>}
        {d.accountHolderName && <Printed label="Account holder">{d.accountHolderName}</Printed>}
        {d.accountNumberMasked && <Printed label="Account number"><MaskedAccountNumber value={d.accountNumberMasked} /></Printed>}
        {d.branchName && <Printed label="Branch">{d.branchName}</Printed>}
        {d.ifscCode && <Printed label="IFSC code">{d.ifscCode}</Printed>}
      </dl>
    </>
  );
}

/** Which account a section goes into: one the person has, or a new one filled in from the statement. */
export function AccountFields({ state, section, accounts, holderName, dispatch }: {
  state: CheckState;
  section: number;
  accounts: Account[];
  /** The person's own name, when the statement has none and it can be saved on the account. */
  holderName: string | null;
  dispatch: Dispatch<CheckAction>;
}) {
  const s = state.sections[section];
  const existing = s.accountChoice === 'existing';
  const claimId = useId();
  return (
    <div className="mt-3.5 grid gap-3 border-t border-ink/10 pt-3.5">
      <div className="import-seg" role="group" aria-label="Which account">
        <button
          type="button" aria-pressed={existing} disabled={accounts.length === 0}
          onClick={() => { if (!existing) dispatch({ type: 'choose-account', section, accountId: s.selectedAccountId }); }}
        >
          One I have
        </button>
        <button type="button" aria-pressed={!existing} onClick={() => { if (existing) dispatch({ type: 'new-account', section }); }}>New account</button>
      </div>
      {existing ? (
        <Field id={fieldId(section, 'account')} label="Account">
          <select
            id={fieldId(section, 'account')} className="import-field" value={s.selectedAccountId}
            onChange={(e) => dispatch({ type: 'choose-account', section, accountId: e.target.value })}
          >
            {/* Without it the first account would look chosen when none is. */}
            {!accounts.some((a) => a.id === s.selectedAccountId) && <option value={s.selectedAccountId} disabled>Choose an account</option>}
            {accounts.map((a) => {
              const synced = a.primarySource === 'ACCOUNT_AGGREGATOR';
              return (
                <option key={a.id} value={a.id} disabled={synced && !a.aaSyncStale}>
                  {a.name} ({a.accountType.replace('_', ' ')}){synced ? (a.aaSyncStale ? ', Bank Sync delayed' : ', Bank Sync active') : ''}
                </option>
              );
            })}
          </select>
        </Field>
      ) : (
        <NewAccount state={state} section={section} s={s} accounts={accounts} dispatch={dispatch} />
      )}
      {holderName && (
        <label htmlFor={claimId} className="flex min-h-[44px] items-start gap-2.5 text-sm text-ink">
          <input
            id={claimId} type="checkbox" className="import-box" checked={state.claimHolder}
            onChange={(e) => dispatch({ type: 'claim-holder', on: e.target.checked })}
          />
          <span>
            This is my account. Save my name ({holderName}) as the account holder.
            <span className="block text-[13px] text-muted">We couldn't read the account holder's name from this statement.</span>
          </span>
        </label>
      )}
    </div>
  );
}
