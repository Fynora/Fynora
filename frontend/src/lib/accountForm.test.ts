import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsApi } from '../api/endpoints';
import { anAccount } from '../test/accountData';
import { afterFailedSave, digitsProblem, ifscProblem, maskedNumber, mayHaveGoneThrough, onlyLastFour } from './accountForm';

vi.mock('../api/endpoints', () => ({ accountsApi: { list: vi.fn() } }));
const list = vi.mocked(accountsApi.list);
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const refused = (status: number, errorCode?: string, message?: string) => ({ response: { status, data: { errorCode, message } } });
const salary = anAccount('a1', 'Salary');

describe('what was typed', () => {
  it('keeps the last four digits of a whole number', () => {
    expect(['4821', '1234 5678 9012 4821', '••••4821', '48', 'abc'].map(onlyLastFour)).toEqual(['4821', '4821', '4821', '48', '']);
  });

  it('writes the number as an import does, and nothing for no digits', () => {
    expect([maskedNumber('4821'), maskedNumber('')]).toEqual(['••••4821', '']);
  });

  it('wants all four digits or none', () => {
    expect([digitsProblem(''), digitsProblem('4821')]).toEqual([undefined, undefined]);
    expect(digitsProblem('482')).toBe('Enter all 4 digits, or leave it empty.');
  });

  it('checks an IFSC as the server does', () => {
    for (const good of ['', '  ', 'ABCD0XXXXXX', ' abcd0xxxxxx ']) expect(ifscProblem(good)).toBeUndefined();
    for (const bad of ['ABCD1XXXXXX', 'ABC00XXXXXX', 'ABCD0XXXXX', 'ABCD0XXXXXXX', 'ABCD0XXX-XX']) expect(ifscProblem(bad)).toMatch(/^An IFSC has 4 letters/);
  });
});

it('a save may have gone through when no answer of ours came back', () => {
  expect([new Error('offline'), refused(500), refused(503)].map(mayHaveGoneThrough)).toEqual([true, true, true]);
  expect([refused(400), refused(409, 'ACC_004')].map(mayHaveGoneThrough)).toEqual([false, false]);
});

describe('after a save that failed', () => {
  beforeEach(() => { list.mockReset(); });

  it("says the server's own words, or the given ones", async () => {
    expect(await afterFailedSave(client(), 'a1', refused(400, 'ACC_001', 'That name is too long.'), 'Try again.')).toEqual({ problem: 'That name is too long.' });
    expect(await afterFailedSave(client(), 'a1', new Error('offline'), 'Try again.')).toEqual({ problem: 'Try again.' });
    expect(list).not.toHaveBeenCalled();
  });

  it.each(['ACC_004', 'CONFLICT', 'NOT_FOUND'])('reads the account again after %s, even when a copy was just read', async (code) => {
    const now = { ...salary, balance: 900, version: 2 };
    list.mockResolvedValue([now]);
    const queries = client();
    queries.setQueryData(['accounts'], [salary]);
    expect(await afterFailedSave(queries, 'a1', refused(409, code), 'Try again.')).toEqual({ now });
    expect(queries.getQueryData(['accounts'])).toEqual([now]);
  });

  it('says the account is gone when it is no longer in the list', async () => {
    list.mockResolvedValue([]);
    expect(await afterFailedSave(client(), 'a1', refused(409, 'ACC_004'), 'Try again.')).toEqual({ problem: 'This account is no longer here, so nothing was saved.' });
  });

  it('says nothing was saved when it cannot be read again', async () => {
    list.mockRejectedValue(new Error('offline'));
    expect(await afterFailedSave(client(), 'a1', refused(409, 'ACC_004'), 'Try again.'))
      .toEqual({ problem: "This account changed while the window was open, so nothing was saved. We couldn't read it again. Please try again." });
    expect(await afterFailedSave(client(), 'a1', refused(404, 'NOT_FOUND'), 'Try again.')).toEqual({ problem: 'This account is no longer here, so nothing was saved.' });
  });
});
