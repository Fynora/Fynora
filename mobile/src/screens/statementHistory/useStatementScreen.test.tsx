import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, statementImportsApi } from '../../api/endpoints';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import type { AccountStatementGroup } from '../../types';
import { useStatementScreen } from './useStatementScreen';

jest.mock('../../api/endpoints', () => ({
  statementImportsApi: { listGroupedByAccount: jest.fn() },
  accountsApi: { coverage: jest.fn() },
}));
const listApi = jest.mocked(statementImportsApi.listGroupedByAccount);
const coverageApi = jest.mocked(accountsApi.coverage);

const sbi = aGroup('sbi', 'SBI Savings', [
  aStatement('dec25', '2025-12-01', '2025-12-31'), aStatement('ny', '2025-12-16', '2026-01-15'),
  aStatement('aug', '2026-08-01', '2026-08-31'), aStatement('oct', '2026-10-01', '2026-10-31'),
]);
const hdfc = aGroup('hdfc', 'HDFC Savings', [aStatement('h1', '2024-05-01', '2024-05-31')]);
const closed = aGroup('closed', 'Axis', [aStatement('x1', '2026-02-01', '2026-02-28')], { deleted: true });
const synced = aGroup('aa', 'Synced', [aStatement('y1', '2026-02-01', '2026-02-28')], { primarySource: 'ACCOUNT_AGGREGATOR' });

type Asked = { accountId?: string; nonce?: number } | undefined;
function start(asked?: Asked) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook((now: Asked) => useStatementScreen(now), { wrapper, initialProps: asked }) };
}
type Hook = ReturnType<typeof start>['result'];
const openId = (r: Hook) => {
  const e = r.current.open;
  return e?.kind === 'statement' ? e.statement.id : e ? `gap ${e.gap.start}` : null;
};
const ready = (r: Hook) => waitFor(() => { expect(r.current.status).toBe('ready'); expect(r.current.checkingGaps).toBe(false); });
async function started(asked?: Asked) {
  const all = start(asked);
  await ready(all.result);
  return all;
}
const without = (id: string): AccountStatementGroup[] => [closed, { ...sbi, statements: sbi.statements.filter((s) => s.id !== id) }, hdfc, synced];

beforeEach(() => {
  listApi.mockReset().mockResolvedValue([closed, sbi, hdfc, synced]);
  coverageApi.mockReset().mockImplementation((id) => Promise.resolve(id === 'sbi' ? aCoverage(sbi, [['2026-09-01', '2026-09-30']]) : aCoverage(hdfc)));
});
afterEach(() => onlineManager.setOnline(true));

describe('loading', () => {
  it('is failed, never empty, when the list cannot be loaded, and loads on a retry', async () => {
    listApi.mockRejectedValueOnce(new Error('down'));
    const { result } = start();
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('failed'));
    await act(() => result.current.refresh());
    await ready(result);
  });
  it('is failed with no connection on a fresh start, not loading for ever', () => {
    onlineManager.setOnline(false);
    const { result } = start();
    expect(result.current.status).toBe('failed');
  });
  it('stays ready when one coverage fails, and says that row is not checked', async () => {
    coverageApi.mockImplementation((id) => (id === 'hdfc' ? Promise.reject(new Error('500')) : Promise.resolve(aCoverage(sbi))));
    const { result } = await started();
    expect(Object.fromEntries(result.current.rows.map((r) => [r.group.accountId, r.gapsKnown]))).toEqual({ sbi: true, hdfc: false, closed: true, aa: true });
  });
  it('asks for no coverage for deleted and Bank Sync accounts, and puts deleted ones last', async () => {
    const { result } = await started();
    expect(coverageApi.mock.calls.map(([id]) => id).sort()).toEqual(['hdfc', 'sbi']);
    expect(result.current.groups.map((g) => g.accountId)).toEqual(['sbi', 'hdfc', 'aa', 'closed']);
  });
  it('keeps the list when a refresh fails', async () => {
    const { result } = await started();
    listApi.mockRejectedValue(new Error('down'));
    await act(() => result.current.refresh());
    expect(result.current.status).toBe('ready');
    expect(result.current.refreshing).toBe(false);
    expect(result.current.groups).toHaveLength(4);
  });
});

describe('the year', () => {
  it('starts at the newest and stays between the first and the last', async () => {
    const { result } = await started();
    expect(result.current).toMatchObject({ year: 2026, years: { first: 2024, last: 2026 } });
    act(() => result.current.setYear(2020));
    expect(result.current.year).toBe(2024);
    act(() => result.current.setYear(2025));
    expect(result.current.year).toBe(2025);
  });
  it('moves to the newest year of an account with nothing in this one', async () => {
    const { result } = await started();
    act(() => result.current.setAccount('sbi'));
    expect(result.current.year).toBe(2026);
    act(() => result.current.setAccount('hdfc'));
    expect(result.current).toMatchObject({ year: 2024, account: 'hdfc' });
  });
});

it('has a sentence for one account with a few statements, without a word on gaps until they are checked', async () => {
  listApi.mockResolvedValue([hdfc]);
  let answer: () => void = () => {};
  coverageApi.mockReturnValue(new Promise((resolve) => { answer = () => resolve(aCoverage(hdfc)); }));
  const { result } = start();
  expect(result.current.short).toBeNull();
  await waitFor(() => expect(result.current.short).toEqual({ title: 'HDFC Savings has 1 statement', line: null }));
  await act(async () => answer());
  await ready(result);
  expect(result.current.short).toEqual({ title: 'HDFC Savings is covered from 1 to 31 May 2024', line: '1 statement.' });
});

describe('asked for one account', () => {
  it('shows it at its newest year, and keeps that year for all of them', async () => {
    const { result } = await started({ accountId: 'hdfc', nonce: 1 });
    expect(result.current).toMatchObject({ account: 'hdfc', year: 2024 });
    act(() => result.current.setAccount(null));
    expect(result.current).toMatchObject({ account: null, year: 2024 });
  });
  it('shows everything for one it does not have', async () => {
    const { result } = await started({ accountId: 'other', nonce: 1 });
    expect(result.current).toMatchObject({ account: null, year: 2026 });
  });
  it('is answered once for each time it is asked', async () => {
    const asked = { accountId: 'hdfc', nonce: 1 };
    const { result, rerender } = await started(asked);
    act(() => { result.current.setAccount('sbi'); result.current.setYear(2025); result.current.setSearch('aug'); });
    rerender({ ...asked });
    expect(result.current).toMatchObject({ account: 'sbi', year: 2025, search: 'aug' });
    rerender({ ...asked, nonce: 2 });
    expect(result.current).toMatchObject({ account: 'hdfc', year: 2024, search: '' });
    rerender(undefined);
    expect(result.current.account).toBe('hdfc');
  });
  it('goes by the dates of its transactions once they are known, for statements that printed none', async () => {
    const undated = aGroup('old', 'Old', [aStatement('u1', null, null, { importedAt: '2026-12-01T00:00:00Z' })]);
    listApi.mockResolvedValue([sbi, undated]);
    let answer: (c: ReturnType<typeof aCoverage>) => void = () => {};
    coverageApi.mockImplementation((id) => (id === 'sbi' ? Promise.resolve(aCoverage(sbi)) : new Promise((done) => { answer = done; })));
    const { result } = start({ accountId: 'old', nonce: 1 });
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', account: 'old', year: 2026 }));
    await act(async () => answer({ ...aCoverage(sbi), accountId: 'old', segments: [{ ...aCoverage(sbi).segments[0], statementImportId: 'u1', periodStart: '2025-03-01', periodEnd: '2025-03-31', approximate: true }] }));
    await waitFor(() => expect(result.current.year).toBe(2025));
  });
});

describe('the account and the search', () => {
  it('falls back to every account when the chosen one goes', async () => {
    const { result } = await started();
    act(() => result.current.setAccount('hdfc'));
    listApi.mockResolvedValue([sbi]);
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.account).toBeNull());
    expect(result.current.year).toBe(2026);
  });
  it('clears both', async () => {
    const { result } = await started();
    act(() => { result.current.setAccount('sbi'); result.current.setSearch('aug'); });
    act(() => result.current.clear());
    expect(result.current).toMatchObject({ account: null, search: '' });
  });
});

describe('what is open', () => {
  it('steps through the account, gaps too, and stops at both ends', async () => {
    const { result } = await started();
    act(() => result.current.openStatement('oct'));
    expect(result.current.next).toBeNull();
    const seen = [openId(result)];
    while (result.current.previous) { act(() => result.current.previous!()); seen.push(openId(result)); }
    expect(seen).toEqual(['oct', 'gap 2026-09-01', 'aug', 'ny', 'dec25']);
  });
  it('moves the year only for a statement that is not in the one shown', async () => {
    const { result } = await started();
    act(() => result.current.openStatement('ny'));
    expect(result.current.year).toBe(2026);
    act(() => result.current.previous!());
    expect(result.current.year).toBe(2025);
    act(() => result.current.next!());
    expect([openId(result), result.current.year]).toEqual(['ny', 2025]);
  });
  it('opens a gap, and closes it quietly once a statement covers it', async () => {
    const { result } = await started();
    act(() => result.current.openGap(result.current.rows[0].gaps[0]));
    expect(openId(result)).toBe('gap 2026-09-01');
    coverageApi.mockResolvedValue(aCoverage(sbi));
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.open).toBeNull());
    expect(result.current.gone).toBe(false);
  });
  it('closes and says so when the statement is gone from a refreshed list', async () => {
    const { result } = await started();
    act(() => result.current.openStatement('aug'));
    listApi.mockResolvedValue(without('aug'));
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.gone).toBe(true));
    expect(result.current.open).toBeNull();
    act(() => result.current.openStatement('oct'));
    expect(result.current.gone).toBe(false);
  });
  it('says nothing about a statement this phone deleted', async () => {
    const { result, client } = await started();
    act(() => result.current.openStatement('aug'));
    await act(async () => { result.current.close(); client.setQueryData(['statement-imports'], without('aug')); });
    await waitFor(() => expect(result.current.entriesOf('sbi').some((e) => e.kind === 'statement' && e.statement.id === 'aug')).toBe(false));
    expect(result.current).toMatchObject({ open: null, gone: false });
  });
  it('shows what a refreshed list says about the open statement', async () => {
    const { result } = await started();
    act(() => result.current.openStatement('aug'));
    listApi.mockResolvedValue([{ ...sbi, statements: sbi.statements.map((s) => (s.id === 'aug' ? { ...s, supersededBy: 'x' } : s)) }]);
    await act(() => result.current.refresh());
    await waitFor(() => expect(result.current.open).toMatchObject({ statement: { id: 'aug', supersededBy: 'x' } }));
  });
});
