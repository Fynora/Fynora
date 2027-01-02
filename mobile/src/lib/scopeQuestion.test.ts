import { QueryClient } from '@tanstack/react-query';
import { peopleApi, transactionsApi } from '../api/endpoints';
import { scopeQuestion } from './askCategoryScope';

jest.mock('../api/endpoints', () => jest.requireActual('../test/mockPaymentApi').mockPaymentApi());
const similar = jest.mocked(transactionsApi.similar);
const change = (type: 'EXPENSE' | 'INCOME' = 'EXPENSE') => ({ category: 'Travel', type, queryClient: new QueryClient() });
beforeEach(() => jest.clearAllMocks());

it('asks about the others when there are some', async () => {
  similar.mockResolvedValue({ similar: 7, keptByUser: 2 });
  expect(await scopeQuestion('t')).toEqual({ kind: 'others', similar: 7, keptByUser: 2 });
});
it('has nothing to ask without others, and no scope when they could not be counted', async () => {
  similar.mockResolvedValueOnce({ similar: 0, keptByUser: 0 });
  expect(await scopeQuestion('t')).toEqual({ scope: 'SIMILAR' });
  similar.mockRejectedValueOnce(new Error('down'));
  expect(await scopeQuestion('t')).toEqual({ scope: undefined });
});
it("asks about a tag that files the person's payments elsewhere, never for money in", async () => {
  jest.mocked(peopleApi.personOf).mockResolvedValue({ personKey: 'k', label: 'Asha' });
  jest.mocked(peopleApi.person).mockResolvedValue({ relationship: 'COOK' } as never);
  similar.mockResolvedValue({ similar: 0, keptByUser: 0 });
  expect(await scopeQuestion('t', change())).toMatchObject({ kind: 'tag', person: { label: 'Asha' }, tag: 'COOK' });
  expect(await scopeQuestion('t', change('INCOME'))).toEqual({ scope: 'SIMILAR' });
});
