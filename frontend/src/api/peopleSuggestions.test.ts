import { describe, it, expect, vi } from 'vitest';
import { peopleApi } from './endpoints';
import { api } from './client';

vi.mock('./client', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: { items: [], expected: [] } }) },
  rawApi: {},
}));

// eslint-disable-next-line @typescript-eslint/unbound-method -- the mock factory's object literal, no `this`
const get = vi.mocked(api.get);

/**
 * People Part 3: the server sends REPAY_CHECK and SETTLE_OWED only to an app that asks, because an
 * older app has no screen for them and an unknown kind breaks its Insights page. This build shows both.
 */
describe('peopleApi.suggestions', () => {
  it('asks for the repay and settle-owed questions', async () => {
    await peopleApi.suggestions();
    expect(get).toHaveBeenCalledWith('/people/suggestions', { params: { also: 'REPAY_CHECK,SETTLE_OWED' } });
  });
});
