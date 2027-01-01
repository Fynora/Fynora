import { beforeEach, describe, expect, it, vi } from 'vitest';
import { transactionsApi } from '../api/endpoints';
import type { PagedResponse } from '../api/endpoints';
import type { Transaction } from '../types';
import { readPayment } from './readPayment';

vi.mock('../api/endpoints', () => ({ transactionsApi: { search: vi.fn() } }));
const search = vi.mocked(transactionsApi.search);
/** `left`: how many there are from this page on. */
const page = (ids: string[], left = ids.length) =>
  ({ content: ids.map((id) => ({ id })), totalElements: left }) as PagedResponse<Transaction>;

describe('reading one payment again', () => {
  beforeEach(() => { search.mockReset(); });

  it('finds it in its day', async () => {
    search.mockResolvedValueOnce(page(['a', 'b']));
    await expect(readPayment('b', '2026-10-05')).resolves.toEqual({ id: 'b' });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toMatchObject({ dateFrom: '2026-10-05', dateTo: '2026-10-05', size: 100, after: undefined });
  });

  it('goes on to the rest of a full day', async () => {
    search.mockResolvedValueOnce(page(['a', 'b'], 3)).mockResolvedValueOnce(page(['c']));
    await expect(readPayment('c', '2026-10-05')).resolves.toEqual({ id: 'c' });
    expect(search.mock.calls[1][0]).toMatchObject({ after: 'b' });
  });

  it('gives null when it is not there, and stops', async () => {
    search.mockResolvedValueOnce(page(['a'], 2)).mockResolvedValueOnce(page(['b']));
    await expect(readPayment('gone', '2026-10-05')).resolves.toBeNull();
    search.mockResolvedValueOnce(page(['a'], 2)).mockResolvedValueOnce(page([], 1));
    await expect(readPayment('gone', '2026-10-05')).resolves.toBeNull();
    expect(search).toHaveBeenCalledTimes(4);
  });
});
