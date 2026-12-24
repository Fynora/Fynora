import { api } from './client';
import { statementRefreshApi } from './endpoints';

/** Re-reading a stored statement can outlast the app's ordinary 30-second limit. */
describe('statement refresh requests', () => {
  afterEach(() => jest.restoreAllMocks());

  it('waits longer than an ordinary request, for all statements and for one', async () => {
    const post = jest.spyOn(api, 'post').mockResolvedValue({ data: { results: [], remaining: 0 } });

    await statementRefreshApi.applyAll();
    await statementRefreshApi.refreshOne('s1', 'SYNTH1234', false);

    expect(post).toHaveBeenNthCalledWith(1, '/statement-refresh/apply', undefined, { timeout: 120_000 });
    expect(post).toHaveBeenNthCalledWith(2, '/statement-imports/s1/refresh',
      { password: 'SYNTH1234', savePassword: false }, { timeout: 120_000 });
    expect(api.defaults.timeout).toBe(30_000);
  });
});
