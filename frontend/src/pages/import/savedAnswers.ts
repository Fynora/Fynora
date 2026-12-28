import type { NewAccountAnswers, ReviewAnswers, RowAnswer, SectionAnswers } from '../../api/endpoints';
import { decide, setIncluded } from '../../lib/importReview';
import type { Account } from '../../types';
import type { SectionState } from './importSection';
import { monthOnOffer, type CheckState } from './importState';

/** The page's answers in the server's shape, and back. Positions only: nothing here holds a payment's text. */

function rowAnswers(s: SectionState): RowAnswer[] {
  return s.rows.flatMap((row, position) => {
    const asked = row.duplicateMatch != null;
    const answer = s.review.decisions[position];
    const decision = asked && answer !== 'unresolved' ? answer : null;
    // A payment that is asked about is ticked by its answer; any other starts ticked.
    const include = !asked && !s.review.included[position] ? false : null;
    const category = s.chosenCategory[position] !== row.suggestedCategory ? s.chosenCategory[position] : null;
    return decision === null && include === null && category === null ? [] : [{ position, include, decision, category }];
  });
}

function sectionAnswers(s: SectionState): SectionAnswers {
  const newAccount: NewAccountAnswers | null = s.accountChosen ? {
    name: s.newName, type: s.newType, openingBalance: s.newOpeningBalance, creditLimit: s.newCreditLimit,
    dueDate: s.newDueDate, bankId: s.newBankId, nameEdited: s.newNameEdited,
  } : null;
  return {
    rows: rowAnswers(s), accountChoice: s.accountChoice, selectedAccountId: s.selectedAccountId || null,
    differentAccountAccepted: s.differentAccountAccepted, newAccount, amountOwed: s.amountOwed, amountOwedSkipped: s.amountOwedSkipped,
  };
}

export function toSavedAnswers(state: CheckState, revision: number): ReviewAnswers {
  return { revision, latestMonthOnly: state.month !== null, claimHolder: state.claimHolder, sections: state.sections.map(sectionAnswers) };
}

function withRows(s: SectionState, answers: RowAnswer[], categories: string[]): SectionState {
  // An empty list means it could not be loaded, which is no reason to undo what the person chose.
  const known = categories.length === 0 ? null
    : new Set([...categories, ...s.rows.filter((r) => r.categorySource === 'file').map((r) => r.suggestedCategory)]);
  let { review } = s;
  const chosenCategory = [...s.chosenCategory];
  for (const { position, include, decision, category } of answers) {
    const row = s.rows[position];
    if (!row) continue;
    if (row.duplicateMatch != null) {
      if (decision) review = decide(s.rows, review, position, decision);
    } else if (include !== null) {
      review = setIncluded(review, position, include);
    }
    if (category !== null && (!known || known.has(category))) chosenCategory[position] = category;
  }
  return { ...s, review, chosenCategory };
}

/** `fresh` with the saved answers on it. `lostAccount`: a chosen account is gone, so the page made its own match again.
 *  `accounts` is null when they are not known, which is no reason to undo a choice. */
export function withSavedAnswers(fresh: CheckState, saved: ReviewAnswers, accounts: Account[] | null, categories: string[]):
  { state: CheckState; lostAccount: boolean } {
  let lostAccount = false;
  const sections = fresh.sections.map((start, i) => {
    const from = saved.sections[i];
    if (!from) return start;
    let s = withRows(start, from.rows ?? [], categories);
    s = { ...s, amountOwed: from.amountOwed ?? '', amountOwedSkipped: from.amountOwedSkipped };
    const form = from.newAccount;
    if (form) {
      s = {
        ...s, accountChosen: true, newName: form.name, newType: form.type as Account['accountType'], newOpeningBalance: form.openingBalance,
        newCreditLimit: form.creditLimit, newDueDate: form.dueDate, newBankId: form.bankId, newNameEdited: form.nameEdited,
      };
    }
    if (from.accountChoice === 'existing') {
      if (from.selectedAccountId && accounts && !accounts.some((a) => a.id === from.selectedAccountId)) {
        lostAccount = true;
        return { ...s, accountChosen: false };
      }
      return { ...s, accountChoice: 'existing' as const, selectedAccountId: from.selectedAccountId ?? '', differentAccountAccepted: from.differentAccountAccepted };
    }
    return form ? { ...s, accountChoice: 'new' as const, selectedAccountId: from.selectedAccountId ?? '' } : s;
  });
  const state = { ...fresh, sections, claimHolder: saved.claimHolder };
  return { state: { ...state, month: saved.latestMonthOnly ? monthOnOffer(state) : null }, lostAccount };
}
