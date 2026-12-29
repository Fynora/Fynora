import type { Dispatch, SetStateAction } from 'react';
import { matchExistingAccount } from '../../lib/accountMatch';
import { beginReview, type RowReview } from '../../lib/importReview';
import { estimateOpeningBalanceFromTotalDue } from '../../lib/newAccountPayload';
import { initialBankChoice } from '../../lib/importBank';
import type {
  Account, DetectedAccountInfo, VerificationReport, StagedAccountSection, StagedRow, UnparseableRow,
} from '../../types';
import { readAmountOwed, shouldAskAmountOwed } from '../../lib/amountOwed';

export type AccountChoice = 'existing' | 'new';

// Per-account review state for the multi-account case (a PDF whose upload detected more than one
// account section, e.g. an HSBC-style composite statement) -- one of these per detected
// StagedAccountSection, holding exactly the same fields the single-account path already tracks as
// flat top-level state, just namespaced per section instead.
//
// `review` is the field this shape was missing, and the whole reason the multi-account path kept
// WI5's pre-WI5 behaviour: with only a flat `included: boolean[]` here, a flagged row could be
// unticked but the user's answer had nowhere to live, so there was no answer and the untick was
// silent. It is now the same RowReview the single-account path holds, produced by the same
// beginReview() -- one review per detected account, because a decision about a row in the savings
// section says nothing about a row in the credit-card section.
export interface SectionState {
  detectedAccount: DetectedAccountInfo;
  rows: StagedRow[];
  review: RowReview;
  chosenCategory: string[];
  accountChoice: AccountChoice;
  selectedAccountId: string;
  // The account the person said yes to although the statement differs from it (accountConflict).
  // Choosing another account asks again.
  differentAccountAccepted: string | null;
  // The person chose the account or filled in the new one. Until then it is only this page's first guess,
  // which may be made again when the accounts change.
  accountChosen: boolean;
  newName: string;
  newType: Account['accountType'];
  newOpeningBalance: string;
  newCreditLimit: string;
  newDueDate: string;
  // The new account's bank, asked per section (lib/importBank.ts): '' until known or chosen.
  newBankId: string;
  // True once the user typed a name of their own, so choosing a bank stops renaming the account.
  newNameEdited: boolean;
  // "Never lose information" (see the engineering principles doc) -- rows the backend couldn't
  // parse into a transaction, shown for transparency, never confirmable into the ledger.
  unparseableRows: UnparseableRow[];
  // Per section, never merged -- one section of a composite statement can verify while another
  // does not, and a combined verdict would hide that.
  verification: VerificationReport | null;
  // "How much do you owe on this card today?", asked per card section (lib/amountOwed.ts).
  amountOwed: string;
  amountOwedSkipped: boolean;
}

/**
 * What the opening balance box starts with for an account of this type. A genuinely detected opening
 * balance always wins; only estimated from the statement's own total amount due when nothing was
 * detected at all -- see estimateOpeningBalanceFromTotalDue's own doc comment for why this is what
 * actually closes the loop on a first credit-card import.
 */
export function openingFor(rows: StagedRow[], detected: DetectedAccountInfo, type: Account['accountType']): string {
  const opening = detected.openingBalance ?? estimateOpeningBalanceFromTotalDue(rows, type, detected.totalAmountDue);
  return opening != null ? String(opening) : '';
}

/** The opening balance was not read but worked out from the total due, so the person is asked to check it. */
export const openingIsEstimated = ({ detectedAccount: d, newType }: Pick<SectionState, 'detectedAccount' | 'newType'>) =>
  d.openingBalance == null && newType === 'CREDIT_CARD' && d.totalAmountDue != null;

export function initialSectionState(section: StagedAccountSection, existingAccounts: Account[]): SectionState {
  const detected = section.detectedAccount;
  // Per section, not per file. This defaulted every section of a composite statement to
  // existingAccounts[0] -- so an HSBC file bundling a savings section and a credit-card section
  // proposed merging both into the same account, which is the one shape of this bug that is
  // wrong even when the user has exactly one account. See matchExistingAccount.
  const match = matchExistingAccount(detected, existingAccounts);
  return {
    detectedAccount: detected,
    rows: section.rows,
    // Was `section.rows.map((r) => !r.likelyDuplicate)` -- the silent filter WI5 removed from the
    // single-account path and left here. beginReview() produces the include flags and the
    // decisions together, so a row can no longer be unticked without also being unanswered.
    review: beginReview(section.rows),
    chosenCategory: section.rows.map((r) => r.suggestedCategory),
    accountChoice: match ? 'existing' : 'new',
    selectedAccountId: match ? match.id : '',
    differentAccountAccepted: null,
    accountChosen: false,
    newName: detected.suggestedName,
    newType: detected.suggestedAccountType,
    newOpeningBalance: openingFor(section.rows, detected, detected.suggestedAccountType),
    newCreditLimit: detected.creditLimit != null ? String(detected.creditLimit) : '',
    newDueDate: detected.paymentDueDate ?? '',
    newBankId: initialBankChoice(detected),
    newNameEdited: false,
    unparseableRows: section.unparseableRows,
    verification: section.verification ?? null,
    amountOwed: '',
    amountOwedSkipped: false,
  };
}

/** Whether a section is asked "How much do you owe on this card today?" -- the same rule as the
 *  single-account review (lib/amountOwed.ts), over this section's own account choice. */
export function sectionAsksAmountOwed(
  s: Pick<SectionState, 'accountChoice' | 'selectedAccountId' | 'newType' | 'newOpeningBalance'>
    & { detectedAccount: DetectedAccountInfo | null },
  existingAccounts: Account[],
): boolean {
  const existing = s.accountChoice === 'existing'
    ? existingAccounts.find((a) => a.id === s.selectedAccountId) ?? null
    : null;
  return shouldAskAmountOwed({
    closingBalance: s.detectedAccount?.closingBalance,
    existing,
    newType: s.accountChoice === 'new' ? s.newType : null,
    newOpeningBalance: s.accountChoice === 'new' ? s.newOpeningBalance : null,
  });
}

/** An answer typed but not usable holds the import: it is never silently dropped. */
export function amountOwedBlocks(asked: boolean, raw: string, skipped: boolean): boolean {
  return asked && !skipped && readAmountOwed(raw).state === 'invalid';
}

// Small helper for updating one section's state within the multiSections array by index --
// used throughout the multi-account review UI above instead of hand-rolling the same
// map-and-replace pattern at every call site.
//
// The patch may be a function of the section's PREVIOUS state, which is what the review actions
// use: a decision computed from the render closure's copy would be lost whenever two updates land
// in the same React batch (clicking "Import anyway" and then immediately "Apply to N similar" is
// exactly that), and losing a duplicate decision silently is the failure this whole item is about.
export function updateSection(
  setMultiSections: Dispatch<SetStateAction<SectionState[] | null>>,
  index: number,
  patch: Partial<SectionState> | ((section: SectionState) => Partial<SectionState>),
) {
  setMultiSections((prev) =>
    prev
      ? prev.map((s, i) => (i === index ? { ...s, ...(typeof patch === 'function' ? patch(s) : patch) } : s))
      : prev
  );
}

/** How one detected account section is named, in its own heading and anywhere else that has to
 *  point at it (the multi-account duplicate gate below the confirm button). One function so the
 *  gate can never name a section differently from the card the user has to scroll to. */
export function sectionLabel(section: SectionState, index: number, total: number): string {
  const bank = section.detectedAccount.bank;
  const suffix = bank.id !== 'OTHER' && bank.officialName ? ` — ${bank.officialName}` : '';
  return `Account ${index + 1} of ${total}${suffix}`;
}
