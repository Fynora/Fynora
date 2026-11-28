import { peopleApi } from './endpoints';
import { api } from './client';

jest.mock('./client', () => ({
  api: { get: jest.fn().mockResolvedValue({ data: { items: [], expected: [] } }) },
  rawApi: {},
}));

const get = (api.get as jest.Mock);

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
