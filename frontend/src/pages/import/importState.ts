import type { FreePlanLimitNotice } from '../../api/endpoints';
import { accountConflict } from '../../lib/accountMatch';
import { accountNameForBank } from '../../lib/importBank';
import type { ReimportNavState } from '../../lib/importNavState';
import {
  applyDecisionToSimilar, decide, decideAllUnresolved, nothingSelected, setIncluded, unresolvedCount,
  type DuplicateDecision, type RowReview,
} from '../../lib/importReview';
import type { Account, BankInfo, StagedAccountSection } from '../../types';
import { amountOwedBlocks, initialSectionState, openingFor, sectionAsksAmountOwed, type SectionState } from './importSection';

/**
 * Everything the person has answered about a statement that has been read, for one account or several.
 * The rules about duplicates stay in lib/importReview.ts; this file holds the answers and says what is
 * still open.
 */
export interface CheckState {
  sections: SectionState[];
  /**
   * "Only November". A filter over what is shown, counted and sent, never a change to a tick or an
   * answer, so undoing it brings back exactly what was there.
   */
  month: { from: string; to: string } | null;
  limit: FreePlanLimitNotice | null;
  /** The person says they have upgraded: the server decides when they press Add. */
  limitOverridden: boolean;
  /** "This is my account", for a statement with no name on it. */
  claimHolder: boolean;
  reimport: ReimportNavState | null;
}

export type SectionEdit = Partial<Pick<SectionState,
  'newName' | 'newType' | 'newOpeningBalance' | 'newCreditLimit' | 'newDueDate' | 'amountOwed' | 'amountOwedSkipped'>>;

export type CheckAction =
  | { type: 'tick'; section: number; index: number; include: boolean }
  | { type: 'decide'; section: number; index: number; decision: DuplicateDecision }
  | { type: 'apply-to-similar'; section: number; index: number }
  | { type: 'decide-all'; section: number; decision: 'import' | 'skip' }
  | { type: 'category'; section: number; index: number; category: string }
  | { type: 'choose-account'; section: number; accountId: string }
  | { type: 'new-account'; section: number }
  | { type: 'accept-different'; section: number; accepted: boolean }
  | { type: 'bank'; section: number; bankId: string; bank: BankInfo | null }
  | { type: 'edit'; section: number; patch: SectionEdit }
  | { type: 'accounts-from'; sections: SectionState[] }
  | { type: 'latest-month'; on: boolean }
  | { type: 'override-limit' }
  | { type: 'claim-holder'; on: boolean };

export function startCheck({ sections, accounts, limit = null, reimport = null }: {
  sections: StagedAccountSection[];
  accounts: Account[];
  limit?: FreePlanLimitNotice | null;
  reimport?: ReimportNavState | null;
}): CheckState {
  return {
    sections: sections.map((s) => {
      const start = initialSectionState(s, accounts);
      // A statement imported again goes back into its own account, whatever the file looks like.
      return reimport ? { ...start, accountChoice: 'existing', selectedAccountId: reimport.accountId } : start;
    }),
    month: null,
    limit: reimport ? null : limit,
    limitOverridden: false,
    claimHolder: false,
    reimport,
  };
}

const inMonth = (state: CheckState, date: string) => !state.month || (date >= state.month.from && date <= state.month.to);

/** The one month on offer, when the limit names one and the file holds one account. */
export function monthOnOffer(state: CheckState): { from: string; to: string } | null {
  const { limit } = state;
  if (state.sections.length !== 1 || !limit?.latestMonthFrom || !limit.latestMonthTo) return null;
  return { from: limit.latestMonthFrom, to: limit.latestMonthTo };
}

/** `next`, but only for the payments on screen: an answer for all never reaches one that is not shown. */
function whereShown(state: CheckState, s: SectionState, next: RowReview): RowReview {
  const shown = s.rows.map((r) => inMonth(state, r.date));
  return {
    included: s.review.included.map((v, i) => (shown[i] ? next.included[i] : v)),
    decisions: s.review.decisions.map((v, i) => (shown[i] ? next.decisions[i] : v)),
  };
}

function changeSection(state: CheckState, s: SectionState, action: Extract<CheckAction, { section: number }>): SectionState {
  switch (action.type) {
    case 'tick': {
      // On a payment that is being asked about, the tick is the answer: one control, one meaning.
      const asked = s.rows[action.index]?.duplicateMatch != null;
      return { ...s, review: asked
        ? decide(s.rows, s.review, action.index, action.include ? 'import' : 'skip')
        : setIncluded(s.review, action.index, action.include) };
    }
    case 'decide':
      return { ...s, review: decide(s.rows, s.review, action.index, action.decision) };
    case 'apply-to-similar':
      return { ...s, review: whereShown(state, s, applyDecisionToSimilar(s.rows, s.review, action.index)) };
    case 'decide-all':
      return { ...s, review: whereShown(state, s, decideAllUnresolved(s.rows, s.review, action.decision)) };
    case 'category':
      return { ...s, chosenCategory: s.chosenCategory.map((c, i) => (i === action.index ? action.category : c)) };
    case 'choose-account':
      if (s.accountChoice === 'existing' && s.selectedAccountId === action.accountId) return { ...s, accountChosen: true };
      return { ...s, accountChoice: 'existing', selectedAccountId: action.accountId, differentAccountAccepted: null, accountChosen: true };
    case 'new-account':
      return { ...s, accountChoice: 'new', differentAccountAccepted: null, accountChosen: true };
    case 'accept-different':
      return { ...s, differentAccountAccepted: action.accepted ? s.selectedAccountId : null };
    case 'bank':
      return { ...s, accountChosen: true, newBankId: action.bankId, newName: s.newNameEdited ? s.newName : accountNameForBank(action.bankId, action.bank) };
    case 'edit': {
      const { amountOwed, amountOwedSkipped, ...form } = action.patch;
      const type = form.newType ?? s.newType;
      // A figure Fynora put there follows the type; one the person typed stays.
      const untouched = s.newOpeningBalance === openingFor(s.rows, s.detectedAccount, s.newType);
      const newOpeningBalance = untouched ? openingFor(s.rows, s.detectedAccount, type) : s.newOpeningBalance;
      return {
        ...s, newOpeningBalance, ...action.patch, newNameEdited: s.newNameEdited || form.newName !== undefined,
        accountChosen: s.accountChosen || Object.keys(form).length > 0,
      };
    }
  }
}

export function checkReducer(state: CheckState, action: CheckAction): CheckState {
  switch (action.type) {
    case 'accounts-from':
      return { ...state, sections: state.sections.map((s, i) => {
        const from = action.sections[i];
        return from && !s.accountChosen ? { ...s, accountChoice: from.accountChoice, selectedAccountId: from.selectedAccountId, differentAccountAccepted: null } : s;
      }) };
    case 'latest-month':
      return { ...state, month: action.on ? monthOnOffer(state) : null };
    case 'override-limit':
      return { ...state, limitOverridden: true };
    case 'claim-holder':
      return { ...state, claimHolder: action.on };
    default:
      return { ...state, sections: state.sections.map((s, i) => (i === action.section ? changeSection(state, s, action) : s)) };
  }
}

/** One account as it is sent: ticks outside the chosen month are off, answers are left alone. */
export function sectionToSend(state: CheckState, i: number): SectionState {
  const s = state.sections[i];
  if (!state.month) return s;
  return { ...s, review: { ...s.review, included: s.review.included.map((v, n) => v && inMonth(state, s.rows[n].date)) } };
}

/** The positions of the payments on screen, before any filter the person sets. */
export function shownRows(state: CheckState, i: number): number[] {
  return state.sections[i].rows.flatMap((r, n) => (inMonth(state, r.date) ? [n] : []));
}

/** Possible duplicates still waiting for an answer, among the payments on screen. */
export function openQuestions(state: CheckState, i: number): number {
  const s = state.sections[i];
  const shown = shownRows(state, i);
  return unresolvedCount(shown.map((n) => s.rows[n]), shown.map((n) => s.review.decisions[n]));
}

/** What Add would add now, in one account or in all of them. Added up in paise, so 0.1 + 0.2 is 0.3. */
export function toAdd(state: CheckState, i?: number): { count: number; out: number; in: number } {
  let count = 0;
  let out = 0;
  let moneyIn = 0;
  state.sections.forEach((s, n) => {
    if (i !== undefined && n !== i) return;
    const { included } = sectionToSend(state, n).review;
    s.rows.forEach((r, at) => {
      if (!included[at]) return;
      count++;
      const paise = Math.round(r.amount * 100);
      if (r.type === 'INCOME') moneyIn += paise; else out += paise;
    });
  });
  return { count, out: out / 100, in: moneyIn / 100 };
}

/** Whether "This is my account" can be offered: no name was read, there is one to save, and the chosen account has none. */
export function holderClaimAvailable(state: CheckState, accounts: Account[] | null, fullName: string | null | undefined): boolean {
  if (state.reimport || state.sections.length !== 1 || !fullName) return false;
  const s = state.sections[0];
  if (s.detectedAccount.accountHolderName) return false;
  if (s.accountChoice === 'new') return true;
  return !accounts?.find((a) => a.id === s.selectedAccountId)?.accountHolderName;
}

export type Blocker = { kind: 'month' | 'duplicates' | 'account' | 'bank' | 'amount-owed' | 'nothing'; section: number; count?: number };

function accountBlocks(s: SectionState, accounts: Account[] | null): boolean {
  if (!accounts) return true;
  if (s.accountChoice === 'new') return false;
  const chosen = accounts.find((a) => a.id === s.selectedAccountId);
  if (!chosen) return true;
  return accountConflict(s.detectedAccount, chosen) !== null && s.differentAccountAccepted !== chosen.id;
}

/**
 * The first thing that stops Add, in the order the page asks for them, or null. `accounts` is null when
 * they could not be loaded: the statement cannot be placed without them.
 */
export function firstBlocker(state: CheckState, accounts: Account[] | null): Blocker | null {
  const first = (test: (s: SectionState, i: number) => boolean) => state.sections.findIndex(test);

  if (state.limit && !state.limitOverridden && !state.month) return { kind: 'month', section: 0 };

  const asked = first((_, i) => openQuestions(state, i) > 0);
  if (asked >= 0) return { kind: 'duplicates', section: asked, count: openQuestions(state, asked) };

  if (!state.reimport) {
    const account = first((s) => accountBlocks(s, accounts));
    if (account >= 0) return { kind: 'account', section: account };
    const bank = first((s) => s.accountChoice === 'new' && s.newBankId === '');
    if (bank >= 0) return { kind: 'bank', section: bank };
    const owed = first((s) => amountOwedBlocks(sectionAsksAmountOwed(s, accounts ?? []), s.amountOwed, s.amountOwedSkipped));
    if (owed >= 0) return { kind: 'amount-owed', section: owed };
  }

  if (state.sections.every((_, i) => nothingSelected(sectionToSend(state, i).review))) return { kind: 'nothing', section: 0 };
  return null;
}
