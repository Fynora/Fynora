import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, statementImportsApi } from '../../api/endpoints';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import { useStatementPage, WIDE } from './useStatementPage';

vi.mock('../../api/endpoints', () => ({
  statementImportsApi: { listGroupedByAccount: vi.fn() },
  accountsApi: { coverage: vi.fn() },
}));

const sbi = aGroup('sbi', 'SBI Savings', [
  aStatement('aug', '2026-08-01', '2026-08-31'), aStatement('oct', '2026-10-01', '2026-10-31'), aStatement('nov', '2026-11-01', '2026-11-30'),
]);
const hdfc = aGroup('hdfc', 'HDFC Savings', [aStatement('h1', '2026-05-01', '2026-05-31')]);
const gone = aGroup('gone', 'Axis Savings', [aStatement('x1', '2026-02-01', '2026-02-28')], { deleted: true });
const synced = aGroup('aa', 'Synced', [aStatement('y1', '2026-02-01', '2026-02-28')], { primarySource: 'ACCOUNT_AGGREGATOR' });
const gapInSbi: [string, string, number, number] = ['2026-09-01', '2026-09-30', 100, 200];

let restore = () => {};
const setWide = (wide: boolean) => { restore(); restore = mockMatchMedia({ [WIDE]: wide }); };

function open(path = '/app/statements') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><MemoryRouter initialEntries={['/app', path]} initialIndex={1}>{children}</MemoryRouter></QueryClientProvider>
  );
  return renderHook(() => ({ page: useStatementPage(), at: useLocation(), go: useNavigate() }), { wrapper });
}
type Hook = ReturnType<typeof open>['result'];
const chosenId = (r: Hook) => {
  const c = r.current.page.chosen;
  return c?.kind === 'statement' ? c.statement.id : c ? `gap ${c.gap.start}` : null;
};
const ready = (r: Hook) => waitFor(() => { expect(r.current.page.status).toBe('ready'); expect(r.current.page.checkingGaps).toBe(false); });

beforeEach(() => {
  setWide(false);
  vi.mocked(statementImportsApi.listGroupedByAccount).mockReset().mockResolvedValue([gone, sbi, hdfc, synced]);
  vi.mocked(accountsApi.coverage).mockReset().mockImplementation((id) => Promise.resolve(id === 'sbi' ? aCoverage(sbi, [gapInSbi]) : aCoverage(hdfc)));
});
afterEach(() => { restore(); restore = () => {}; });

describe('loading', () => {
  it('is failed, never an empty list, when the list cannot be loaded, and loads on a retry', async () => {
    vi.mocked(statementImportsApi.listGroupedByAccount).mockRejectedValueOnce(new Error('offline'));
    const { result } = open();
    expect(result.current.page.status).toBe('loading');
    await waitFor(() => expect(result.current.page.status).toBe('failed'));
    act(() => result.current.page.retry());
    await waitFor(() => expect(result.current.page.status).toBe('ready'));
  });

  it('stays ready when one coverage fails, and says that row is not checked', async () => {
    vi.mocked(accountsApi.coverage).mockImplementation((id) => (id === 'hdfc' ? Promise.reject(new Error('500')) : Promise.resolve(aCoverage(sbi, [gapInSbi]))));
    const { result } = open();
    await ready(result);
    const known = Object.fromEntries(result.current.page.rows.map((r) => [r.group.accountId, r.gapsKnown]));
    expect(known).toEqual({ sbi: true, hdfc: false, gone: true, aa: true });
  });

  it('asks for no coverage for deleted and Bank Sync accounts, and puts deleted ones last', async () => {
    const { result } = open();
    await ready(result);
    expect(vi.mocked(accountsApi.coverage).mock.calls.map(([id]) => id).sort()).toEqual(['hdfc', 'sbi']);
    expect(result.current.page.groups.map((g) => g.accountId)).toEqual(['sbi', 'hdfc', 'aa', 'gone']);
  });
});

describe('the chosen statement', () => {
  it('is the one in the address, and an unknown one is ignored', async () => {
    const first = open('/app/statements?statement=h1');
    await ready(first.result);
    expect(chosenId(first.result)).toBe('h1');
    const second = open('/app/statements?statement=nope');
    await ready(second.result);
    expect(chosenId(second.result)).toBeNull();
  });

  it('is nothing on a small screen, and the newest of the first account on a wide one, with the address left alone', async () => {
    const small = open();
    await ready(small.result);
    expect(chosenId(small.result)).toBeNull();
    setWide(true);
    const wide = open();
    await ready(wide.result);
    expect(chosenId(wide.result)).toBe('nov');
    expect(wide.result.current.at.search).toBe('');
  });

  it('goes in the address, and Back closes it even after switching', async () => {
    const { result } = open();
    await ready(result);
    act(() => result.current.page.choose('nov'));
    expect(result.current.at.search).toBe('?statement=nov');
    act(() => result.current.page.choose('h1'));
    expect(chosenId(result)).toBe('h1');
    act(() => { void result.current.go(-1); });
    await waitFor(() => expect(chosenId(result)).toBeNull());
    expect(result.current.at.pathname).toBe('/app/statements');
  });

  it('leaves no extra step in the history when it is closed', async () => {
    const { result } = open();
    await ready(result);
    act(() => result.current.page.choose('nov'));
    act(() => result.current.page.close());
    await waitFor(() => expect(chosenId(result)).toBeNull());
    act(() => { void result.current.go(-1); });
    await waitFor(() => expect(result.current.at.pathname).toBe('/app'));
  });

  it('closes to the page itself when the address opened it', async () => {
    const { result } = open('/app/statements?statement=nov&from=mail');
    await ready(result);
    act(() => result.current.page.close());
    await waitFor(() => expect(chosenId(result)).toBeNull());
    expect(result.current.at).toMatchObject({ pathname: '/app/statements', search: '?from=mail' });
  });
});

describe('gaps and the statements around them', () => {
  it('opens a gap without the address, and Back or close leaves it', async () => {
    const { result } = open();
    await ready(result);
    const gap = result.current.page.rows[0].gaps[0];
    act(() => result.current.page.chooseGap(gap));
    expect(chosenId(result)).toBe('gap 2026-09-01');
    expect(result.current.at.search).toBe('');
    act(() => result.current.page.close());
    expect(chosenId(result)).toBeNull();
  });

  it('steps through one account by date, over the gap, and stops at the ends', async () => {
    const { result } = open('/app/statements?statement=nov');
    await ready(result);
    expect(result.current.page.next).toBeNull();
    const seen: (string | null)[] = [];
    while (result.current.page.previous) {
      act(() => result.current.page.previous!());
      seen.push(chosenId(result));
      if (seen.length > 9) break;
    }
    expect(seen).toEqual(['oct', 'gap 2026-09-01', 'aug']);
    act(() => result.current.page.next!());
    expect(chosenId(result)).toBe('gap 2026-09-01');
    act(() => result.current.page.next!());
    expect(chosenId(result)).toBe('oct');
  });

  it('closes a gap and the statement under it together', async () => {
    const { result } = open('/app/statements?statement=oct');
    await ready(result);
    act(() => result.current.page.previous!());
    expect(chosenId(result)).toBe('gap 2026-09-01');
    act(() => result.current.page.close());
    await waitFor(() => expect(chosenId(result)).toBeNull());
  });
});

describe('after a delete', () => {
  it('takes the row away at once and opens the one below it, then the one above, then closes', async () => {
    const { result } = open('/app/statements?statement=oct');
    await ready(result);
    act(() => result.current.page.removed('oct'));
    await waitFor(() => expect(chosenId(result)).toBe('aug'));
    expect(result.current.page.groups[0].statements.map((s) => s.id)).toEqual(['aug', 'nov']);
    act(() => result.current.page.removed('aug'));
    await waitFor(() => expect(chosenId(result)).toBe('nov'));
    act(() => result.current.page.removed('nov'));
    await waitFor(() => expect(chosenId(result)).toBeNull());
    expect(result.current.page.groups.map((g) => g.accountId)).toEqual(['hdfc', 'aa', 'gone']);
  });

  it('opens the earlier copy when its replacement is deleted', async () => {
    const g = aGroup('sbi', 'SBI Savings', [
      aStatement('old', '2026-10-01', '2026-10-31', { supersededBy: 'oct2' }), aStatement('oct2', '2026-10-01', '2026-10-31'), aStatement('aug', '2026-08-01', '2026-08-31'),
    ]);
    vi.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([g]);
    const { result } = open('/app/statements?statement=oct2');
    await ready(result);
    act(() => result.current.page.removed('oct2'));
    await waitFor(() => expect(chosenId(result)).toBe('old'));
  });

  it('leaves the open statement alone when another one was deleted', async () => {
    const { result } = open('/app/statements?statement=oct');
    await ready(result);
    act(() => result.current.page.removed('nov'));
    await waitFor(() => expect(result.current.page.groups[0].statements).toHaveLength(2));
    expect(chosenId(result)).toBe('oct');
  });
});
