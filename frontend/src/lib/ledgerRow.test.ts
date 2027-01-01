import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types';
import { dayHeading, isPerson, rowWords } from './ledgerRow';

const payment = (more: Partial<Transaction> = {}) => ({ reconciliationStatus: 'OK', counterpartyType: 'UNKNOWN', ...more }) as Transaction;
const words = (more: Partial<Transaction>) => rowWords(payment(more)).map((w) => w.word);

describe('the words of a row', () => {
  it('says nothing of an ordinary payment', () => {
    expect(rowWords(payment())).toEqual([]);
  });

  it.each([
    ['DUPLICATE', 'Duplicate'], ['TRANSFER', 'Transfer'], ['REFUND', 'Refund'], ['REVERSAL', 'Reversed'],
    ['INVESTMENT_TRANSFER', 'Investment'], ['SUPERSEDED', 'Replaced'],
  ] as const)('names %s', (reconciliationStatus, word) => {
    expect(words({ reconciliationStatus })).toEqual([word]);
  });

  it('puts what there is to answer first, and marks it', () => {
    const all = rowWords(payment({ needsCategoryReview: true, pendingBankCorrection: true, reconciliationStatus: 'REFUND', cardInstalment: true, international: true }));
    expect(all.map((w) => w.word)).toEqual(['Check category', 'Bank correction', 'Refund', 'EMI instalment', 'International']);
    expect(all.filter((w) => w.ask).map((w) => w.word)).toEqual(['Check category', 'Bank correction']);
  });
});

it('knows a person by the kind, the name given or the tag', () => {
  expect(isPerson(payment())).toBe(false);
  expect(isPerson(payment({ counterpartyType: 'BUSINESS' }))).toBe(false);
  expect(isPerson(payment({ counterpartyType: 'PERSON' }))).toBe(true);
  expect(isPerson(payment({ personName: 'Sample Friend' }))).toBe(true);
  expect(isPerson(payment({ relationship: 'COOK' }))).toBe(true);
});

it('heads a day in full, with the year when it is not this one', () => {
  const year = new Date().getFullYear();
  expect(dayHeading(`${year}-12-25`)).toMatch(/^[A-Z][a-z]+day, 25 December$/);
  expect(dayHeading('2020-12-25')).toBe('Friday, 25 December 2020');
});
