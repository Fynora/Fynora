import { beforeEach, describe, expect, it, vi } from 'vitest';
import { transactionsApi } from './endpoints';
import { api } from './client';

vi.mock('./client', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: 'got' }),
    post: vi.fn().mockResolvedValue({ data: 'posted' }),
    put: vi.fn().mockResolvedValue({ data: 'saved' }),
  },
  rawApi: {},
}));

// eslint-disable-next-line @typescript-eslint/unbound-method -- the mock factory's object literal, no `this`
const [get, post, put] = [vi.mocked(api.get), vi.mocked(api.post), vi.mocked(api.put)];

describe('transactionsApi, for the Transactions page', () => {
  beforeEach(() => { get.mockClear(); post.mockClear(); put.mockClear(); });

  it('asks for the totals of a filtered list, by month or by day', async () => {
    await expect(transactionsApi.summary({ accountId: 'a1', needsReview: true }, 'day')).resolves.toBe('got');
    expect(get).toHaveBeenCalledWith('/transactions/summary', { params: { accountId: 'a1', needsReview: true, by: 'day' } });
  });

  it('undoes the last "Only this one"', async () => {
    await expect(transactionsApi.undoCategory('t1')).resolves.toBe('posted');
    expect(post).toHaveBeenCalledWith('/transactions/t1/category/undo');
  });

  it('asks which statement a payment came from', async () => {
    await expect(transactionsApi.source('t1')).resolves.toBe('got');
    expect(get).toHaveBeenCalledWith('/transactions/t1/source');
  });

  it('saves with the version that was opened', async () => {
    await transactionsApi.update('t1', { notes: 'sample', version: 4 });
    expect(put).toHaveBeenCalledWith('/transactions/t1', { notes: 'sample', version: 4 });
  });
});
