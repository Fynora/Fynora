import type { Transaction } from '../types';
import { formatDate } from '../utils/date';
import { CARD_INSTALMENT_LABEL, CARD_INSTALMENT_NOTE } from './cardInstalment';

export interface RowWord { word: string; hint?: string; ask?: boolean }

const KIND: Partial<Record<Transaction['reconciliationStatus'], RowWord>> = {
  DUPLICATE: { word: 'Duplicate', hint: 'Matched as a repeat of another transaction' },
  TRANSFER: { word: 'Transfer', hint: 'Matched as money moving between your own accounts' },
  REFUND: { word: 'Refund', hint: 'Matched as a refund of an earlier purchase' },
  REVERSAL: { word: 'Reversed', hint: 'Matched as a reversal of an earlier purchase' },
  INVESTMENT_TRANSFER: { word: 'Investment', hint: 'Excluded from spend as an investment transfer' },
  SUPERSEDED: { word: 'Replaced', hint: 'A newer upload of this statement period replaced it' },
};

/** What a payment's row says beside its title. An ordinary payment says nothing. `ask` marks the ones with
 *  something to answer. */
export function rowWords(t: Transaction): RowWord[] {
  const words: RowWord[] = [];
  if (t.needsCategoryReview) words.push({ word: 'Check category', ask: true });
  if (t.pendingBankCorrection) words.push({ word: 'Bank correction', ask: true });
  const kind = KIND[t.reconciliationStatus];
  if (kind) words.push(kind);
  if (t.cardInstalment) words.push({ word: CARD_INSTALMENT_LABEL, hint: CARD_INSTALMENT_NOTE });
  if (t.international) words.push({ word: 'International' });
  return words;
}

/** Whether the other side is a person, whose name must never be looked up as a brand. */
export const isPerson = (t: Transaction) => t.counterpartyType === 'PERSON' || !!t.personName || !!t.relationship;

/** "Friday, 25 December", with the year when it is not this one. */
export function dayHeading(date: string): string {
  const thisYear = date.startsWith(`${new Date().getFullYear()}-`);
  return `${formatDate(date, { weekday: 'long' })}, ${formatDate(date, { day: 'numeric', month: 'long', ...(thisYear ? {} : { year: 'numeric' }) })}`;
}
