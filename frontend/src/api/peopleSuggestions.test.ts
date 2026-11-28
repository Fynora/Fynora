import { describe, it, expect, vi } from 'vitest';
import { aiInsightsApi, peopleApi } from './endpoints';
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

/** Insights' "To look at" reads /insights/look-at, which holds the same kinds back from an app that does
 *  not ask; this build asks there too, with or without a month. */
describe('aiInsightsApi.lookAt', () => {
  it('asks for the repay and settle-owed questions', async () => {
    await aiInsightsApi.lookAt();
    expect(get).toHaveBeenCalledWith('/insights/look-at', { params: { also: 'REPAY_CHECK,SETTLE_OWED' } });
    await aiInsightsApi.lookAt('2026-11');
    expect(get).toHaveBeenCalledWith('/insights/look-at', { params: { month: '2026-11', also: 'REPAY_CHECK,SETTLE_OWED' } });
  });
});
