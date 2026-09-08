import type { Account, DetectedAccountInfo, StagedAccountSection, StagedRow, UnparseableRow } from '../types';
import { matchExistingAccount } from './accountMatch';
import { beginReview, unresolvedCount, type RowReview } from './importReview';
import { initialAccountForm, initialCategories, type NewAccountForm } from './importPayload';

/**
 * One detected account's own review state, within a multi-account (composite) statement.
 *
 * Mirrors `frontend/src/pages/Import.tsx`'s `SectionState` field for field -- same reason
 * `lib/accountMatch.ts` is a verbatim port rather than a mobile-specific reimplementation: two
 * divergent answers to "what does reviewing one detected account look like" is itself a defect
 * generator. The one deliberate difference is `accountForm: NewAccountForm` in place of web's five
 * flat `new*` fields -- this app already has that shape from the single-account path
 * (lib/importPayload.ts) and `buildNewAccountPayload` takes it directly, so reusing it here avoids
 * a second, parallel new-account shape existing only for this screen.
 */
export interface SectionState {
  detectedAccount: DetectedAccountInfo;
  rows: StagedRow[];
  review: RowReview;
  chosenCategory: string[];
  unparseableRows: UnparseableRow[];
  accountChoice: 'existing' | 'new';
  selectedAccountId: string;
  accountForm: NewAccountForm;
}

/** Starts reviewing one detected account section -- the multi-account counterpart of
 *  ImportScreen's own `hydrateReviewFrom`, one call per `StagedAccountSection`. */
export function initialSectionState(section: StagedAccountSection, existingAccounts: Account[]): SectionState {
  const detected = section.detectedAccount;
  // Per section, not per file -- see matchExistingAccount's own comment on the bug this replaced.
  // A composite statement bundling a savings section and a credit-card section must not default
  // both to the same first existing account.
  const matched = matchExistingAccount(detected, existingAccounts);
  return {
    detectedAccount: detected,
    rows: section.rows,
    review: beginReview(section.rows),
    chosenCategory: initialCategories(section.rows),
    unparseableRows: section.unparseableRows,
    accountChoice: matched ? 'existing' : 'new',
    selectedAccountId: matched ? matched.id : '',
    accountForm: initialAccountForm(detected),
  };
}

/** How many duplicate questions, across every section, nobody has answered yet. One number over
 *  all of them: a composite statement is confirmed as one action (confirmMulti), so one
 *  unanswered row anywhere blocks all of it, the same way one unanswered row blocks a
 *  single-account import. */
export function outstandingMultiCount(sections: Pick<SectionState, 'rows' | 'review'>[]): number {
  return sections.reduce((n, s) => n + unresolvedCount(s.rows, s.review.decisions), 0);
}

/**
 * Whether "Confirm all N accounts" may fire.
 *
 * Mirrors the disabled condition on the web app's own multi-account confirm button
 * (frontend/src/pages/Import.tsx): a section left on "an existing account" with nothing actually
 * selected, or any outstanding duplicate question anywhere. Deliberately does NOT also require
 * includedCount > 0 per section or overall -- the reviewed web behaviour this mirrors doesn't gate
 * on that either, and diverging here would be inventing a rule neither client actually enforces.
 */
export function canConfirmMultiImport(
  sections: Pick<SectionState, 'accountChoice' | 'selectedAccountId' | 'rows' | 'review'>[]
): boolean {
  if (sections.some((s) => s.accountChoice === 'existing' && !s.selectedAccountId)) return false;
  return outstandingMultiCount(sections) === 0;
}

/** "Account 1 of 2 — HDFC Bank" -- mirrors frontend/src/pages/Import.tsx's sectionLabel. */
export function sectionLabel(section: Pick<SectionState, 'detectedAccount'>, index: number, total: number): string {
  const bank = section.detectedAccount.bank;
  const suffix = bank?.id && bank.id !== 'OTHER' && bank.officialName ? ` — ${bank.officialName}` : '';
  return `Account ${index + 1} of ${total}${suffix}`;
}
