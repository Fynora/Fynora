import { aiInsightsApi, insightsApi, peopleApi } from './endpoints';
import { api } from './client';

jest.mock('./client', () => ({
  api: {
    get: jest.fn().mockResolvedValue({ data: { items: [], expected: [] } }),
    put: jest.fn().mockResolvedValue({}), delete: jest.fn().mockResolvedValue({}),
  },
  rawApi: {},
}));

const get = (api.get as jest.Mock);

/**
 * People Parts 3, 7b and 7c: the server sends REPAY_CHECK, SETTLE_OWED, PART_CHECK and REPEAT_CHECK only to an app that asks, because an
 * older app has no screen for them and an unknown kind breaks its Insights page. This build shows all three.
 */
describe('peopleApi.suggestions', () => {
  it('asks for the repay, settle-owed and split-part questions', async () => {
    await peopleApi.suggestions();
    expect(get).toHaveBeenCalledWith('/people/suggestions', { params: { also: 'REPAY_CHECK,SETTLE_OWED,PART_CHECK,REPEAT_CHECK' } });
  });
});

/** Insights' "Worth a look" reads /insights/look-at, which holds the same kinds back from an app that does not ask, and
 *  the new page's findings with them; this build asks there too, with or without a month. */
describe('aiInsightsApi.lookAt', () => {
  const also = 'PAGE_V2,EQUAL_PAYMENTS,BANK_CHARGE,PRICE_CHANGE,REPAY_CHECK,SETTLE_OWED,PART_CHECK,REPEAT_CHECK';

  it('asks for the new page, its findings and every question about people', async () => {
    await aiInsightsApi.lookAt();
    expect(get).toHaveBeenCalledWith('/insights/look-at', { params: { also } });
    await aiInsightsApi.lookAt('2026-11');
    expect(get).toHaveBeenCalledWith('/insights/look-at', { params: { month: '2026-11', also } });
  });
});

/** The keys can name a payee, so they travel in the body and never in the address. */
describe('insightsApi changes', () => {
  it('sends the row in the body', async () => {
    await insightsApi.undoAcknowledge('PRICE_CHANGE', 'sample tv|2026-11');
    expect(api.delete).toHaveBeenCalledWith('/insights/acknowledgements', { data: { kind: 'PRICE_CHANGE', itemKey: 'sample tv|2026-11' } });
    const row = { kind: 'NEW_RECURRING' as const, itemKey: 'sample gym' };
    await insightsApi.saveRow(row);
    expect(api.put).toHaveBeenCalledWith('/insights/saved', row);
    await insightsApi.unsaveRow(row);
    expect(api.delete).toHaveBeenCalledWith('/insights/saved', { data: row });
  });
});
