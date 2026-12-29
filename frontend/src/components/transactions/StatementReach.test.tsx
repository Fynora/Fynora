import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Period } from '../../lib/ledgerAddress';
import type { Account } from '../../types';
import { StatementReach } from './StatementReach';

const account = (id: string, name: string, end: string | null) => ({ id, name, bank: { shortName: 'Bank' }, lastStatementPeriodEnd: end }) as Account;
const accounts = [account('a', 'Sample Savings', '2026-12-26'), account('b', 'Sample Card', '2026-12-15'), account('c', 'By hand', null)];
const line = (period: Period, accountId?: string, list = accounts) =>
  render(<StatementReach period={period} accounts={list} accountId={accountId} />).container.textContent;

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-29T10:00:00') }); });
afterEach(() => { vi.useRealTimers(); });

it('says how far each account goes, without those that have no statement', () => {
  expect(line({ kind: 'all' })).toBe('Statements go up to 26 Dec for Sample Savings, 15 Dec for Sample Card.');
  expect(line({ kind: 'range', from: '2026-10-05' })).toBe('Statements go up to 26 Dec for Sample Savings, 15 Dec for Sample Card.');
});

it('says nothing when there is no statement at all', () => {
  expect(line({ kind: 'all' }, undefined, [accounts[2]])).toBe('');
  expect(line({ kind: 'month', month: '2026-12' }, undefined, [])).toBe('');
  expect(line({ kind: 'all' }, 'c')).toBe('');
});

it('says when a month, or the month of a day, is not complete', () => {
  expect(line({ kind: 'month', month: '2026-12' })).toBe('December is not complete. Statements go up to 26 Dec for Sample Savings, 15 Dec for Sample Card.');
  expect(line({ kind: 'day', day: '2026-12-05' })).toMatch(/^December is not complete/);
  expect(line({ kind: 'month', month: '2026-11' })).toBe('');
  expect(line({ kind: 'month', month: '2026-12' }, undefined, [account('a', 'Whole', '2026-12-31'), accounts[1]]))
    .toBe('December is not complete. Statements go up to 15 Dec for Sample Card.');
});

it('covers only the account shown', () => {
  expect(line({ kind: 'all' }, 'b')).toBe('Statements go up to 15 Dec for Sample Card.');
});

it('adds the year when it is not this one, and the bank when the account has no name', () => {
  expect(line({ kind: 'all' }, undefined, [account('a', '', '2025-12-31')])).toBe('Statements go up to 31 Dec 2025 for Bank.');
});
