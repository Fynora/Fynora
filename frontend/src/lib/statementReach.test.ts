import { describe, expect, it } from 'vitest';
import type { Account } from '../types';
import { statementReach } from './statementReach';

const account = (id: string, name: string, end: string | null) => ({ id, name, bank: { shortName: 'Sample Bank' }, lastStatementPeriodEnd: end }) as Account;
const savings = account('a', 'Sample Savings', '2026-12-26');
const card = account('b', 'Sample Card', '2026-12-15');
const byHand = account('c', 'By hand', null);
const accounts = [savings, card, byHand];
const now = new Date('2026-12-29T10:00:00');

describe('how far the statements go', () => {
  it('names every account that has one, on all dates and on a range', () => {
    const said = { text: 'Statements go up to 26 Dec for Sample Savings, 15 Dec for Sample Card.', incomplete: false };
    expect(statementReach({ kind: 'all' }, accounts, undefined, now)).toEqual(said);
    expect(statementReach({ kind: 'range', from: '2026-10-05' }, accounts, undefined, now)).toEqual(said);
  });

  it('names one account when the list is of one', () => {
    expect(statementReach({ kind: 'all' }, accounts, 'b', now)?.text).toBe('Statements go up to 15 Dec for Sample Card.');
  });

  it('says when a month, or the month of a day, is not complete', () => {
    expect(statementReach({ kind: 'month', month: '2026-12' }, accounts, undefined, now))
      .toEqual({ text: 'December is not complete. Statements go up to 26 Dec for Sample Savings, 15 Dec for Sample Card.', incomplete: true });
    expect(statementReach({ kind: 'day', day: '2026-12-05' }, accounts, undefined, now)?.incomplete).toBe(true);
  });

  it('names only the accounts that stop short of the month', () => {
    expect(statementReach({ kind: 'month', month: '2026-12' }, [account('d', 'Whole', '2026-12-31'), card], undefined, now)?.text)
      .toBe('December is not complete. Statements go up to 15 Dec for Sample Card.');
  });

  it('says nothing for a month they cover, or when there is no statement', () => {
    expect(statementReach({ kind: 'month', month: '2026-11' }, accounts, undefined, now)).toBeNull();
    expect(statementReach({ kind: 'all' }, [byHand], undefined, now)).toBeNull();
    expect(statementReach({ kind: 'all' }, accounts, 'c', now)).toBeNull();
    expect(statementReach({ kind: 'all' }, [], undefined, now)).toBeNull();
  });

  it('gives the year when it is not this one, and the bank when the account has no name', () => {
    expect(statementReach({ kind: 'all' }, [account('e', '', '2025-12-31')], undefined, now)?.text).toBe('Statements go up to 31 Dec 2025 for Sample Bank.');
  });
});
