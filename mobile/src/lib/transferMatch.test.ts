import { aPayment } from '../test/ledgerData';
import { likelyMatches, matchFilters } from './transferMatch';

const t = aPayment({ id: 't', amount: 5000, date: '2026-12-30', accountId: 'a1' });
const other = (id: string, over = {}) => aPayment({ id, amount: 5000, type: 'INCOME', accountId: 'a2', date: '2026-12-30', ...over });

it('looks for the same amount the other way, five days each side, over a new year', () => {
  expect(matchFilters(t)).toEqual({ type: 'INCOME', amountMin: 5000, amountMax: 5000, dateFrom: '2026-12-25', dateTo: '2027-01-04', size: 100 });
  expect(matchFilters({ ...t, type: 'INCOME', date: '2028-03-01' })).toMatchObject({ type: 'EXPENSE', dateFrom: '2028-02-25', dateTo: '2028-03-06' });
});

it('gives the nearest day first', () => {
  const rows = [other('far', { date: '2027-01-03' }), other('near', { date: '2026-12-29' }), other('same')];
  expect(likelyMatches(t, rows).map((r) => r.id)).toEqual(['same', 'near', 'far']);
});

it('leaves out itself, its own account, its own direction and payments already joined', () => {
  const rows = [
    t, other('mine', { accountId: 'a1' }), other('out', { type: 'EXPENSE' }), other('joined', { reconciliationStatus: 'TRANSFER' }),
    other('waiting', { reconciliationStatus: 'TRANSFER', awaitingTransferPartner: true }),
  ];
  expect(likelyMatches(t, rows).map((r) => r.id)).toEqual(['waiting']);
});
