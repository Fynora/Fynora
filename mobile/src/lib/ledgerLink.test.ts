import { viewOfLink } from './ledgerLink';

const link = { label: 'Anything', nonce: 1 };

describe('viewOfLink', () => {
  it('turns a whole month into the month', () => {
    expect(viewOfLink({ ...link, dateFrom: '2026-09-01', dateTo: '2026-09-30' })).toEqual({ period: { kind: 'month', month: '2026-09' }, sortOpen: false });
  });

  it('keeps other dates as they are, and one day as a day', () => {
    expect(viewOfLink({ ...link, dateFrom: '2026-09-03', dateTo: '2026-10-02' }).period).toEqual({ kind: 'range', from: '2026-09-03', to: '2026-10-02' });
    expect(viewOfLink({ ...link, dateFrom: '2026-09-03', dateTo: '2026-09-03' }).period).toEqual({ kind: 'day', day: '2026-09-03' });
    expect(viewOfLink({ ...link, dateFrom: '2026-09-03' }).period).toEqual({ kind: 'range', from: '2026-09-03' });
  });

  it('has nothing in it that the link does not carry', () => {
    expect(viewOfLink(link)).toEqual({ period: { kind: 'all' }, sortOpen: false });
  });

  it('takes a category by its id when it has one, and by its name when it does not', () => {
    expect(viewOfLink({ ...link, categoryId: 'c1', categoryName: 'Dining' })).toEqual({ period: { kind: 'all' }, sortOpen: false, categoryId: 'c1' });
    expect(viewOfLink({ ...link, categoryName: 'Dining' })).toEqual({ period: { kind: 'all' }, sortOpen: false, categoryName: 'Dining' });
  });

  it('carries the account, the search, the payee and the person', () => {
    expect(viewOfLink({ ...link, accountId: 'a1', keyword: ' tea ', payeeOf: 't1', personOf: 't2' }))
      .toEqual({ period: { kind: 'all' }, sortOpen: false, accountId: 'a1', q: 'tea', payeeOf: 't1', personOf: 't2' });
    expect(viewOfLink({ ...link, keyword: '  ' })).toEqual({ period: { kind: 'all' }, sortOpen: false });
  });
});
