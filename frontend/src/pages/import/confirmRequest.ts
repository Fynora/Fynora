import type { ConfirmPayload, MultiAccountConfirmPayload } from '../../api/endpoints';
import { amountOwedToSend } from '../../lib/amountOwed';
import { toConfirmedRows } from '../../lib/importReview';
import { toNewAccountPayload } from '../../lib/newAccountPayload';
import type { Account, DetectedAccountInfo } from '../../types';
import { sectionAsksAmountOwed, type SectionState } from './importSection';

/**
 * What the page sends when the person presses Add, built in one place for all three ways in: one
 * account, several accounts in one file, and importing a statement again. The ways used to build
 * their own and drifted apart, losing answers and deposit details on one of them.
 */

/** The parts of a section a request is built from. The single-account page can hold no detected
 *  account until a statement is staged. */
export type SectionToAdd = Pick<SectionState,
  | 'rows' | 'review' | 'chosenCategory' | 'accountChoice' | 'selectedAccountId'
  | 'newName' | 'newType' | 'newOpeningBalance' | 'newCreditLimit' | 'newDueDate' | 'newBankId'
  | 'amountOwed' | 'amountOwedSkipped'
> & { detectedAccount: DetectedAccountInfo | null };

export interface AddContext {
  existingAccounts: Account[];
  /** The question about a different account holder's name was answered. */
  ownershipAcknowledged: boolean;
  /** "This is my account". */
  holderIsMine: boolean;
}

/** What `statementImportsApi.confirmReimport` takes. */
export type ReimportConfirmPayload = Omit<ConfirmPayload, 'newAccount' | 'sessionId'>;

function rowsAndFigures(s: SectionToAdd) {
  const detected = s.detectedAccount;
  return {
    rows: toConfirmedRows(s.rows, s.review, s.chosenCategory),
    existingAccountId: s.accountChoice === 'existing' ? s.selectedAccountId : null,
    statementOpeningBalance: detected?.openingBalance ?? null,
    statementClosingBalance: detected?.closingBalance ?? null,
    statementPeriodStart: detected?.statementPeriodStart ?? null,
    statementPeriodEnd: detected?.statementPeriodEnd ?? null,
    totalAmountDue: detected?.totalAmountDue ?? null,
    paymentDueDate: detected?.paymentDueDate ?? null,
  };
}

function forNewImport(s: SectionToAdd, existingAccounts: Account[]) {
  return {
    ...rowsAndFigures(s),
    newAccount: s.accountChoice === 'new' ? toNewAccountPayload(s, s.detectedAccount) : null,
    amountOwedToday: amountOwedToSend(sectionAsksAmountOwed(s, existingAccounts), s.amountOwed, s.amountOwedSkipped),
  };
}

/** Left out, not sent as false, when the question was never asked. */
function nameAnswers(ctx: Pick<AddContext, 'ownershipAcknowledged' | 'holderIsMine'>) {
  return {
    userConfirmedContinue: ctx.ownershipAcknowledged ? true : undefined,
    holderIsMine: ctx.holderIsMine ? true : undefined,
  };
}

/** One account. No idempotency key: the server claims an import once, so it cannot be added twice. */
export function buildConfirm(sessionId: string, s: SectionToAdd, ctx: AddContext): ConfirmPayload {
  return { sessionId, ...forNewImport(s, ctx.existingAccounts), ...nameAnswers(ctx) };
}

/**
 * A statement imported again. It replaces one already on its account, so it makes no account and never
 * asks for the amount owed. `idempotencyKey` stays the same when one attempt is tried again, so the
 * server refuses to add the statement's payments a second time (V133).
 */
export function buildReimportConfirm(
  s: SectionToAdd,
  ctx: Omit<AddContext, 'existingAccounts'>,
  password: string | undefined,
  idempotencyKey: string,
): ReimportConfirmPayload {
  return { ...rowsAndFigures(s), password, ...nameAnswers(ctx), idempotencyKey };
}

/** Several accounts in one file, in the order they were staged. */
export function buildMultiConfirm(
  sessionId: string,
  sections: SectionToAdd[],
  ctx: Pick<AddContext, 'existingAccounts'>,
): MultiAccountConfirmPayload {
  return { sessionId, sections: sections.map((s) => forNewImport(s, ctx.existingAccounts)) };
}
