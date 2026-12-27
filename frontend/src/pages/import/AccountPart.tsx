import { useState } from 'react';
import { BankLogo } from '../../components/BankLogo';
import { MaskedAccountNumber } from '../../components/MaskedAccountNumber';
import { sameBankAccounts } from '../../lib/accountMatch';
import { bankHint, bankSourceOf } from '../../lib/importBank';
import { BankPicker } from '../../components/BankPicker';
import type { Account, BankInfo, DetectedAccountInfo } from '../../types';
import { formatDate } from '../../utils/date';
import type { AccountChoice } from './importSection';
import { fmt, productLabel } from './importText';

/**
 * What the engine thinks this section is, and how sure it is.
 *
 * Two deliberately different messages. A confident, validated product is a one-line confirmation.
 * Anything the engine could not identify or could not prove asks the user instead of quietly
 * prefilling a guess -- because a wrong product writes wrong data into their net worth silently,
 * while asking costs one dropdown. The evidence is shown on demand so the answer can be argued
 * with rather than taken on trust.
 */
function ProductDetectionNotice({ detected }: { detected: DetectedAccountInfo }) {
  const [showEvidence, setShowEvidence] = useState(false);

  if (!detected.productNeedsReview && detected.detectedProduct !== 'UNKNOWN') {
    return (
      <div className="md:col-span-2 flex items-center gap-2 text-xs text-muted">
        <span aria-hidden="true">✓</span>
        <p>
          This looks like a <span className="font-semibold text-ink">{productLabel(detected.detectedProduct)}</span>.
        </p>
      </div>
    );
  }

  return (
    <div className="md:col-span-2 bg-warning-bg border border-warning/60 rounded-lg px-3 py-2.5">
      <p className="text-xs text-ink">
        {detected.detectedProduct === 'UNKNOWN'
          ? 'We couldn’t tell the account type from this statement.'
          : `This looks like a ${productLabel(detected.detectedProduct)}, but we couldn’t confirm it from the statement.`}
        {' '}Pick the right type below.
      </p>
      {detected.productEvidence?.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowEvidence((v) => !v)}
            aria-expanded={showEvidence}
            className="mt-1.5 text-xs text-primary underline underline-offset-2"
          >
            {showEvidence ? 'Hide' : 'Why?'}
          </button>
          {showEvidence && (
            <ul className="mt-1.5 space-y-0.5 text-2xs text-muted list-disc list-inside">
              {detected.productEvidence.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** The month "Import only the latest month" imports, with its own figures (null when unknown). */
interface LatestMonthFigures {
  from: string;
  to: string;
  opening: number | null;
  closing: number | null;
}

// The existing-vs-new account picker + new-account detail fields -- shared between the
// single-account review step and each account card in the multi-account review step, so the two
// stay pixel-identical instead of drifting apart as separate copies.
export function AccountChoiceFields({
  idPrefix,
  existingAccounts,
  detectedAccount,
  accountChoice,
  setAccountChoice,
  selectedAccountId,
  setSelectedAccountId,
  newName,
  setNewName,
  newBankId,
  chooseBank,
  newType,
  setNewType,
  newOpeningBalance,
  setNewOpeningBalance,
  newCreditLimit,
  setNewCreditLimit,
  newDueDate,
  setNewDueDate,
  hideChoiceRadio,
  holderClaim,
  latestMonth = null,
}: {
  // This component renders once per account card on the multi-account path (one call site below,
  // once per `multiSections` entry) -- a hardcoded id here duplicated across every card, and
  // `htmlFor`/`getElementById` label association (what both a real label click and a screen
  // reader use) always resolves to the FIRST id in the document, so every label past the first
  // card silently pointed at the first card's own field. Callers pass a value unique to their
  // instance; the single-account call site passes the literal ids this component always used, so
  // that path's ids are unchanged.
  idPrefix: string;
  // "Import only the latest month" chosen: the month and its own figures, which the import records
  // in place of the whole statement's (the server derives them; the form only shows them). Null
  // otherwise.
  latestMonth?: LatestMonthFigures | null;
  existingAccounts: Account[];
  detectedAccount: DetectedAccountInfo | null;
  accountChoice: AccountChoice;
  setAccountChoice: (v: AccountChoice) => void;
  selectedAccountId: string;
  setSelectedAccountId: (v: string) => void;
  newName: string;
  setNewName: (v: string) => void;
  // The new account's bank ('' = not chosen yet) and the choice handler, which also renames the
  // account after the bank unless the user typed a name of their own.
  newBankId: string;
  chooseBank: (bankId: string, bank: BankInfo | null) => void;
  newType: Account['accountType'];
  setNewType: (v: Account['accountType']) => void;
  newOpeningBalance: string;
  setNewOpeningBalance: (v: string) => void;
  newCreditLimit: string;
  setNewCreditLimit: (v: string) => void;
  newDueDate: string;
  setNewDueDate: (v: string) => void;
  // The single-account review step renders its own choice-radio pair above this component (kept
  // there rather than duplicated inside, since it sits alongside a heading this component doesn't
  // own) -- the multi-account case renders it here instead, once per account card.
  hideChoiceRadio?: boolean;
  // Single-account review only: the statement's holder name was not read, and the user may say the
  // account is theirs, which saves their profile name as its holder (ConfirmRequest.holderIsMine).
  holderClaim?: { profileName: string; checked: boolean; onChange: (v: boolean) => void };
}) {
  const bankSource = detectedAccount ? bankSourceOf(detectedAccount) : 'NONE';
  // The hint names where a pre-filled bank came from, so it goes once the user picks another one.
  const hint = detectedAccount && newBankId === detectedAccount.bank.id ? bankHint(bankSource) : null;
  const sameBank = accountChoice === 'new'
    ? sameBankAccounts(newBankId, newType, existingAccounts, detectedAccount?.accountNumberMasked)
    : [];
  const bankNoteId = hint || newBankId === '' ? `${idPrefix}-bank-note` : undefined;
  return (
    <>
      {!hideChoiceRadio && (
        <div className="flex gap-4 mb-4">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="radio"
              checked={accountChoice === 'existing'}
              onChange={() => setAccountChoice('existing')}
              disabled={existingAccounts.length === 0}
            />
            Use an existing account
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="radio" checked={accountChoice === 'new'} onChange={() => setAccountChoice('new')} />
            Create a new account from this statement
          </label>
        </div>
      )}

      {accountChoice === 'existing' ? (
        <select
          aria-label="Select an existing account"
          value={selectedAccountId}
          onChange={(e) => setSelectedAccountId(e.target.value)}
          className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full max-w-sm"
        >
          {existingAccounts.length === 0 && <option value="">No accounts yet</option>}
          {/* Without this, an empty choice shows the first account as if it were selected, and
              picking that same account fires no change -- so Confirm stays disabled for no reason
              the user can see. */}
          {existingAccounts.length > 0 && selectedAccountId === '' && (
            <option value="" disabled>Choose an account</option>
          )}
          {existingAccounts.map((a) => (
            <option
              key={a.id}
              value={a.id}
              disabled={a.primarySource === 'ACCOUNT_AGGREGATOR' && !a.aaSyncStale}
            >
              {a.name} ({a.accountType.replace('_', ' ')})
              {a.primarySource === 'ACCOUNT_AGGREGATOR'
                ? a.aaSyncStale
                  ? ' — Bank Sync delayed (manual import available)'
                  : ' — Bank Sync active'
                : ''}
            </option>
          ))}
        </select>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {detectedAccount && <ProductDetectionNotice detected={detectedAccount} />}
          <div className="md:col-span-2">
            <label htmlFor={`${idPrefix}-bank`} className="block text-xs uppercase text-muted mb-1">Bank</label>
            <BankPicker
              id={`${idPrefix}-bank`}
              value={newBankId}
              onChange={chooseBank}
              includeBanks={detectedAccount && bankSource !== 'NONE' ? [detectedAccount.bank] : []}
              describedBy={bankNoteId}
            />
            {hint ? (
              <p id={bankNoteId} className="text-xs text-primary mt-1 flex items-center gap-1.5">
                {detectedAccount && <BankLogo bank={detectedAccount.bank} size={16} />}
                {hint}
              </p>
            ) : newBankId === '' ? (
              <p id={bankNoteId} className="text-xs text-muted mt-1">
                We couldn&apos;t tell which bank this statement is from. Choose it, or Other bank, so the account isn&apos;t labelled wrongly.
              </p>
            ) : null}
            {sameBank.length > 0 && (
              <p className="text-xs text-ink mt-1" data-testid={`${idPrefix}-same-bank-offer`}>
                {sameBank.length === 1
                  ? <>You already have <span className="font-semibold">{sameBank[0].name}</span> at this bank. </>
                  : <>You already have {sameBank.length} accounts of this type at this bank. </>}
                <button
                  type="button"
                  className="text-primary font-medium hover:underline"
                  onClick={() => {
                    setAccountChoice('existing');
                    setSelectedAccountId(sameBank.length === 1 ? sameBank[0].id : '');
                  }}
                >
                  {sameBank.length === 1 ? 'Import into it instead' : 'Choose one instead'}
                </button>
              </p>
            )}
          </div>
          <div>
            <label htmlFor={`${idPrefix}-account-name`} className="block text-xs uppercase text-muted mb-1">Account name</label>
            <input id={`${idPrefix}-account-name`} value={newName} onChange={(e) => setNewName(e.target.value)} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
          </div>
          <div>
            <label htmlFor={`${idPrefix}-account-type`} className="block text-xs uppercase text-muted mb-1">Account type</label>
            <select id={`${idPrefix}-account-type`} value={newType} onChange={(e) => setNewType(e.target.value as Account['accountType'])} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full">
              <option value="SAVINGS">Savings</option>
              <option value="CREDIT_CARD">Credit card</option>
              <option value="WALLET">Wallet</option>
              <option value="INVESTMENT">Investment</option>
            </select>
          </div>
          {latestMonth && latestMonth.opening != null ? (
            // The month's own opening, read off the statement: the import records this whatever is
            // typed, so it is shown, not asked for (break-test 2026-11-25).
            <div>
              <label htmlFor={`${idPrefix}-opening-balance`} className="block text-xs uppercase text-muted mb-1">
                Opening balance on {formatDate(latestMonth.from)} <span className="normal-case text-primary">(from the statement)</span>
              </label>
              <input id={`${idPrefix}-opening-balance`} type="number" value={String(latestMonth.opening)} readOnly
                className="bg-bg text-muted border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
          ) : (
          <div>
            <label htmlFor={`${idPrefix}-opening-balance`} className="block text-xs uppercase text-muted mb-1">
              {latestMonth ? 'Opening balance at the start of the statement' : 'Opening balance'}{' '}
              {detectedAccount?.openingBalance != null && <span className="normal-case text-primary">(from statement)</span>}
              {detectedAccount?.openingBalance == null && newType === 'CREDIT_CARD' && detectedAccount?.totalAmountDue != null && (
                <span className="normal-case text-primary">(estimated from total due)</span>
              )}
            </label>
            <input id={`${idPrefix}-opening-balance`} type="number" value={newOpeningBalance} onChange={(e) => setNewOpeningBalance(e.target.value)} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            {latestMonth && (
              <p className="text-xs text-muted mt-1" data-testid={`${idPrefix}-carried-opening-note`}>
                Fynora carries it forward to {formatDate(latestMonth.from)} using the statement&apos;s earlier transactions.
              </p>
            )}
            {detectedAccount?.openingBalance == null && newType === 'CREDIT_CARD' && detectedAccount?.totalAmountDue != null && (
              <p className="text-xs text-muted mt-1">
                We couldn&apos;t read or check the previous balance, so we worked it out from the total amount due
                ({fmt(detectedAccount.totalAmountDue)}) minus these transactions. Check it against your statement before
                you confirm.
              </p>
            )}
          </div>
          )}
          {detectedAccount?.accountHolderName && (
            <div>
              <label htmlFor={`${idPrefix}-account-holder`} className="block text-xs uppercase text-muted mb-1">Account holder (from statement)</label>
              <input id={`${idPrefix}-account-holder`} value={detectedAccount.accountHolderName} disabled className="border border-border rounded-lg px-3 py-2 text-sm w-full bg-bg text-muted" />
            </div>
          )}
          {holderClaim && (
            <label className="flex items-start gap-2 text-sm text-ink md:col-span-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={holderClaim.checked}
                onChange={(e) => holderClaim.onChange(e.target.checked)}
              />
              <span>
                This is my account. Save my name ({holderClaim.profileName}) as the account holder.
                <span className="block text-xs text-muted">We couldn&apos;t read the account holder&apos;s name from this statement.</span>
              </span>
            </label>
          )}
          {detectedAccount?.accountNumberMasked && (
            <div>
              <span className="block text-xs uppercase text-muted mb-1">Account number (from statement)</span>
              {/* Hidden by default with an eye to reveal, matching how the Accounts page shows the
                  same field. This used to render the number outright in a disabled input -- the one
                  place in the app that did, and the one screen most likely to be shared while
                  someone walks through an import. What "reveal" shows is the bank's own masked form
                  (e.g. "XXXXXX4587"); a full number does not exist to show. */}
              <div className="border border-border rounded-lg px-3 py-2 text-sm w-full bg-bg text-muted">
                <MaskedAccountNumber value={detectedAccount.accountNumberMasked} />
              </div>
            </div>
          )}
          {detectedAccount?.branchName && (
            <div>
              <label htmlFor={`${idPrefix}-branch`} className="block text-xs uppercase text-muted mb-1">Branch (from statement)</label>
              <input id={`${idPrefix}-branch`} value={detectedAccount.branchName} disabled className="border border-border rounded-lg px-3 py-2 text-sm w-full bg-bg text-muted" />
            </div>
          )}
          {detectedAccount?.ifscCode && (
            <div>
              <label htmlFor={`${idPrefix}-ifsc`} className="block text-xs uppercase text-muted mb-1">IFSC code (from statement)</label>
              <input id={`${idPrefix}-ifsc`} value={detectedAccount.ifscCode} disabled className="border border-border rounded-lg px-3 py-2 text-sm w-full bg-bg text-muted" />
            </div>
          )}
          {newType === 'CREDIT_CARD' && (
            <>
              <div>
                <label htmlFor={`${idPrefix}-credit-limit`} className="block text-xs uppercase text-muted mb-1">Credit limit</label>
                <input id={`${idPrefix}-credit-limit`} type="number" value={newCreditLimit} onChange={(e) => setNewCreditLimit(e.target.value)} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
              </div>
              <div>
                <label htmlFor={`${idPrefix}-due-date`} className="block text-xs uppercase text-muted mb-1">Payment due date</label>
                <input id={`${idPrefix}-due-date`} type="date" value={newDueDate} onChange={(e) => setNewDueDate(e.target.value)} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
              </div>
              {detectedAccount?.totalAmountDue != null && (
                <div>
                  <span className="block text-xs uppercase text-muted mb-1">Total amount due (from statement)</span>
                  <div className="border border-border rounded-lg px-3 py-2 text-sm w-full bg-bg text-muted">
                    {fmt(detectedAccount.totalAmountDue)}
                  </div>
                </div>
              )}
            </>
          )}
          {latestMonth ? (
            <div className="md:col-span-2 text-xs text-muted" data-testid={`${idPrefix}-latest-month-figures`}>
              <span>Importing {formatDate(latestMonth.from)} to {formatDate(latestMonth.to)}. </span>
              {latestMonth.closing != null && (
                <span>Closing balance on {formatDate(latestMonth.to)}: {fmt(latestMonth.closing)}.</span>
              )}
            </div>
          ) : (detectedAccount?.statementPeriodStart || detectedAccount?.closingBalance != null) && (
            <div className="md:col-span-2 text-xs text-muted">
              {detectedAccount?.statementPeriodStart && (
                <span>Statement period: {detectedAccount.statementPeriodStart} to {detectedAccount.statementPeriodEnd}. </span>
              )}
              {detectedAccount?.closingBalance != null && <span>Closing balance on statement: {fmt(detectedAccount.closingBalance)}.</span>}
            </div>
          )}
        </div>
      )}
    </>
  );
}
