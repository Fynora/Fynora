import { aPage, aPayment } from '../test/ledgerData';
import { DEFAULT_LEDGER_FILTERS, differsOnlyInKeyword, getLedgerNextPageParam, LEDGER_PAGE_SIZE, ledgerPageRequest } from './ledgerDefaults';

it('asks for twenty at a time, newest first', () => {
  expect(LEDGER_PAGE_SIZE).toBe(20);
  expect(DEFAULT_LEDGER_FILTERS).toEqual({ size: 20, sortField: 'date', sortDir: 'desc' });
});

/**
 * A page number counts rows from the top of the list. A transaction added or deleted on the server
 * between two page requests shifts every later page by one row, so the next page repeated a row or
 * stepped over one. The list names the last row it holds and the server continues from there.
 */
describe('the next page', () => {
  const rows = (...ids: string[]) => ids.map((id) => aPayment({ id }));

  it('is named by the last row of the last page, and counted here', () => {
    const p0 = aPage(rows('a', 'b'), { totalElements: 6, totalPages: 3 });
    // What a server that understands `after` sends back for the second request.
    const rest = aPage(rows('c', 'd'), { totalElements: 4, totalPages: 2 });
    const end = aPage(rows('e', 'f'), { totalElements: 2, totalPages: 1 });
    expect(getLedgerNextPageParam(p0, [p0])).toEqual({ page: 1, after: 'b' });
    expect(getLedgerNextPageParam(rest, [p0, rest])).toEqual({ page: 2, after: 'd' });
    expect(getLedgerNextPageParam(end, [p0, rest, end])).toBeUndefined();
  });

  it('works against a server that pages by number only', () => {
    const p0 = aPage(rows('a'), { totalElements: 2, totalPages: 2 });
    const p1 = aPage(rows('b'), { page: 1, totalElements: 2, totalPages: 2 });
    expect(getLedgerNextPageParam(p0, [p0])).toEqual({ page: 1, after: 'a' });
    expect(getLedgerNextPageParam(p1, [p0, p1])).toBeUndefined();
  });

  it('goes by number after an empty page that promises more', () => {
    const empty = aPage([], { totalElements: 40, totalPages: 2 });
    expect(getLedgerNextPageParam(empty, [empty])).toBe(1);
  });

  it('becomes request params, also when it is a bare number from an older saved cache', () => {
    expect(ledgerPageRequest(3)).toEqual({ page: 3 });
    expect(ledgerPageRequest({ page: 2, after: 'd' })).toEqual({ page: 2, after: 'd' });
  });
});

describe('differsOnlyInKeyword', () => {
  const base = DEFAULT_LEDGER_FILTERS;
  it('holds when the typed search is all that changed', () => {
    expect(differsOnlyInKeyword({ ...base, keyword: 'a' }, { ...base, keyword: 'ab' })).toBe(true);
    expect(differsOnlyInKeyword(base, { ...base, keyword: 'ab' })).toBe(true);
  });
  it('does not when anything else did', () => {
    expect(differsOnlyInKeyword(base, { ...base, type: 'INCOME' })).toBe(false);
    expect(differsOnlyInKeyword({ ...base, dateFrom: '2026-10-01' }, base)).toBe(false);
  });
});
