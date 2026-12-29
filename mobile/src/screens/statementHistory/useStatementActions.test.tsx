import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { ENTITLEMENT_REQUIRED, PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED, RATE_LIMITED, STATEMENT_SUMMARY_TOO_LARGE } from '../../api/errorCodes';
import { AppAlert } from '../../lib/appAlert';
import { expectHaptics } from '../../test/haptics';
import { aGroup, aStatement } from '../../test/statementData';
import type { AccountStatementGroup } from '../../types';
import { useStatementActions } from './useStatementActions';

jest.mock('../../api/endpoints', () => ({
  statementImportsApi: { reimport: jest.fn(), remove: jest.fn(), downloadFile: jest.fn(), downloadSummary: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
const mockTabs = jest.fn();
const mockMore = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ getParent: () => ({ navigate: mockTabs }), navigate: mockMore }),
}));
const api = jest.mocked(statementImportsApi);
const plans = jest.mocked(entitlementsApi);

const nov = aStatement('nov', '2026-11-01', '2026-11-30', {
  fileName: 'nov.pdf', displayTitle: 'SBI Savings ••4821', displaySubtitle: 'Nov 2026 statement',
  downloadFileName: 'Fynora_SBI_Nov2026.pdf', summaryFileName: 'Fynora_SBI_Nov2026_Summary.pdf',
});
const old = aStatement('old', '2026-11-01', '2026-11-30', { supersededBy: 'nov' });
const oct = aStatement('oct', '2026-10-01', '2026-10-31', { fileName: 'oct.pdf' });
const group = aGroup('sbi', 'SBI Savings', [nov, old, oct]);

const staged = (over = {}) => ({
  staging: { rows: [], totalParsed: 0, flaggedDuplicates: 0, unparseableRows: [], detectedAccount: {} as never }, accountId: 'sbi', accountName: 'SBI Savings', ...over,
});
const refusal = (errorCode: string, status = 422) => Object.assign(new Error('Request failed'), {
  isAxiosError: true, response: { status, data: { errorCode, message: 'server words' } },
});
const plan = (planCode: string, features: Record<string, boolean>) => ({ planCode, planName: planCode, features });

async function start(openId: string | null = 'nov') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['statement-imports'], [group]);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const onClose = jest.fn();
  const onGone = jest.fn();
  const hook = renderHook(({ id }: { id: string | null }) => useStatementActions({ openId: id, onClose, onGone }), { wrapper, initialProps: { id: openId } });
  await act(async () => {});
  const ids = () => client.getQueryData<AccountStatementGroup[]>(['statement-imports'])![0].statements.map((s) => s.id);
  return { ...hook, client, onClose, onGone, ids };
}

beforeEach(() => {
  mockTabs.mockReset();
  mockMore.mockReset();
  api.reimport.mockReset().mockResolvedValue(staged());
  api.remove.mockReset().mockResolvedValue(undefined as never);
  api.downloadFile.mockReset().mockResolvedValue(undefined);
  api.downloadSummary.mockReset().mockResolvedValue(undefined);
  plans.mine.mockReset().mockResolvedValue(plan('PLUS', { STATEMENT_SUMMARY_PDF: true, EXTENDED_HISTORY: true }));
});

describe('importing again', () => {
  it('goes without a password first, closes, and hands the rows to the Import tab', async () => {
    const onlyMonth = { from: '2026-11-01', to: '2026-11-30' };
    api.reimport.mockResolvedValue(staged({ onlyMonth }));
    const { result, onClose } = await start();
    act(() => result.current.startAgain(nov));
    await act(() => result.current.importAgain(nov));
    expect(api.reimport).toHaveBeenCalledWith('nov', undefined);
    expect(onClose).toHaveBeenCalled();
    expect(result.current.again).toBeNull();
    const [screenName, params] = mockTabs.mock.calls[0];
    expect(screenName).toBe('Import');
    expect(params.reimport).toMatchObject({ statementImportId: 'nov', accountId: 'sbi', onlyMonth, password: undefined, nonce: expect.any(Number) });
    expectHaptics({});
  });
  it('asks for a password only when the server does, then says when it is wrong, and passes the right one on', async () => {
    api.reimport.mockRejectedValueOnce(refusal(PDF_PASSWORD_REQUIRED)).mockRejectedValueOnce(refusal(PDF_PASSWORD_INVALID));
    const { result } = await start();
    await act(() => result.current.importAgain(nov));
    expect(result.current.again).toEqual({ statementId: 'nov', needsPassword: true, wrong: false, error: null });
    await act(() => result.current.importAgain(nov, 'WRONG999'));
    expect(result.current.again).toMatchObject({ needsPassword: true, wrong: true, error: null });
    expect(mockTabs).not.toHaveBeenCalled();
    await act(() => result.current.importAgain(nov, 'AAAA1234'));
    expect(api.reimport).toHaveBeenLastCalledWith('nov', 'AAAA1234');
    // Confirming reads the stored file again and needs it (StatementImportService.confirmReimport).
    expect(mockTabs.mock.calls[0][1].reimport.password).toBe('AAAA1234');
  });
  it('gives a real failure as one, and keeps asking for the password if it was needed', async () => {
    api.reimport.mockRejectedValueOnce(refusal(PDF_PASSWORD_REQUIRED)).mockRejectedValueOnce(refusal('GEN_002'));
    const { result } = await start();
    await act(() => result.current.importAgain(nov));
    await act(() => result.current.importAgain(nov, 'AAAA1234'));
    expect(result.current.again).toEqual({ statementId: 'nov', needsPassword: true, wrong: false, error: 'server words' });
  });
  it('stages once for a double tap', async () => {
    const { result } = await start();
    await act(async () => { void result.current.importAgain(nov); void result.current.importAgain(nov); });
    expect(api.reimport).toHaveBeenCalledTimes(1);
  });
});

describe('deleting', () => {
  async function ask(hook: Awaited<ReturnType<typeof start>>, held: number | null = 21, returning: number | null = 3, statement = nov) {
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    act(() => hook.result.current.askDelete(statement, group, held, returning));
    const [title, message, buttons] = alert.mock.calls[0];
    alert.mockRestore();
    return { title, message, labels: buttons!.map((b) => b.text), confirm: () => buttons!.find((b) => b.text === 'Delete')!.onPress!() };
  }
  it('says what goes and what comes back', async () => {
    const hook = await start();
    expect(await ask(hook)).toMatchObject({
      title: 'Delete Nov 2026 statement?',
      message: 'This deletes the statement and the 21 transactions it added. Your account balance may change. Your other transactions stay.\n\nThe earlier copy comes back. Its 3 transactions will count again.',
      labels: ['Keep it', 'Delete'],
    });
    expect((await ask(hook, null, null, oct)).message).toBe('This deletes the statement and the transactions it added. Your account balance may change. Your other transactions stay.');
    expect((await ask(hook, 12, null, old)).message).toBe("This deletes the replaced copy and its 12 transactions. They aren't counted now, so your balance stays the same.");
    expectHaptics({});
  });
  it('deletes once for a double tap, closes, and takes its row away', async () => {
    const hook = await start();
    const { confirm } = await ask(hook);
    await act(async () => { confirm(); confirm(); });
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect(hook.onClose).toHaveBeenCalledTimes(1);
    expect(hook.onGone).not.toHaveBeenCalled();
    expect(hook.ids()).toEqual(['old', 'oct']);
    expectHaptics({ success: 1 });
  });
  it('keeps the statement and says so when it fails, under that statement only', async () => {
    api.remove.mockRejectedValueOnce(new Error('down'));
    const hook = await start();
    const { confirm } = await ask(hook);
    await act(async () => { confirm(); });
    expect(hook.result.current.errorFor('nov', 'delete')).toBe("We couldn't delete this statement. Please try again.");
    expect(hook.result.current.errorFor('nov', 'file')).toBeNull();
    expect(hook.result.current.errorFor('oct', 'delete')).toBeNull();
    expect(hook.onClose).not.toHaveBeenCalled();
    expect(hook.ids()).toEqual(['nov', 'old', 'oct']);
    expectHaptics({ error: 1 });
  });
});

describe('the two files', () => {
  it('shares both under the names the server gave, and safe ones without', async () => {
    const { result } = await start();
    await act(() => result.current.original(nov));
    await act(() => result.current.summary(nov));
    await act(() => result.current.original(oct));
    await act(() => result.current.summary(oct));
    expect(api.downloadFile.mock.calls).toEqual([['nov', 'Fynora_SBI_Nov2026.pdf'], ['oct', 'oct.pdf']]);
    expect(api.downloadSummary.mock.calls).toEqual([['nov', 'Fynora_SBI_Nov2026_Summary.pdf'], ['oct', 'Fynora_Summary.pdf']]);
  });
  it('runs one at a time, across statements and kinds', async () => {
    let finish: () => void = () => {};
    api.downloadSummary.mockReturnValue(new Promise<void>((r) => { finish = r; }));
    const { result } = await start();
    await act(async () => { void result.current.summary(nov); void result.current.summary(nov); void result.current.original(oct); });
    expect(result.current.downloading).toEqual({ statementId: 'nov', kind: 'summary' });
    expect(api.downloadSummary).toHaveBeenCalledTimes(1);
    expect(api.downloadFile).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(result.current.downloading).toBeNull();
  });
  it('asks for no summary on Free, and says it is part of Plus', async () => {
    plans.mine.mockResolvedValue(plan('FREE', {}));
    const { result } = await start();
    await waitFor(() => expect(result.current).toMatchObject({ summaryIncluded: false, wholeFileAllowed: false }));
    await act(() => result.current.summary(nov));
    expect(result.current.plusFor).toBe('nov');
    expect(api.downloadSummary).not.toHaveBeenCalled();
    act(() => result.current.showPlans());
    expect(mockMore).toHaveBeenCalledWith('Subscription');
    expect(result.current.plusFor).toBeNull();
  });
  it('locks nothing while the plan is not known, and believes the server when it refuses', async () => {
    plans.mine.mockRejectedValue(new Error('offline'));
    api.downloadSummary.mockRejectedValue(refusal(ENTITLEMENT_REQUIRED, 403));
    const { result } = await start();
    expect(result.current).toMatchObject({ summaryIncluded: null, wholeFileAllowed: null });
    await act(() => result.current.summary(nov));
    expect(result.current.plusFor).toBe('nov');
    expect(result.current.errorFor('nov', 'file')).toBeNull();
    expect(plans.mine).toHaveBeenCalledTimes(2);
  });
  it('does not turn another statement into a Plus page when the refusal arrives late', async () => {
    let refuse: (e: unknown) => void = () => {};
    plans.mine.mockRejectedValue(new Error('offline'));
    api.downloadSummary.mockReturnValue(new Promise<void>((_, reject) => { refuse = reject; }));
    const { result, rerender } = await start();
    await act(async () => { void result.current.summary(nov); });
    rerender({ id: 'oct' });
    await act(async () => refuse(refusal(ENTITLEMENT_REQUIRED, 403)));
    expect(result.current.plusFor).toBeNull();
  });
  it.each([STATEMENT_SUMMARY_TOO_LARGE, RATE_LIMITED])("gives the server's reason for %s", async (code) => {
    api.downloadSummary.mockRejectedValue(refusal(code));
    const { result } = await start();
    await act(() => result.current.summary(nov));
    expect(result.current.errorFor('nov', 'file')).toBe('server words');
    expect(result.current.errorFor('oct', 'file')).toBeNull();
  });
});

describe('a statement the server no longer has', () => {
  it.each(['importAgain', 'original', 'summary', 'delete'] as const)('is taken off the list, not called a failure: %s', async (action) => {
    for (const call of [api.reimport, api.remove, api.downloadFile, api.downloadSummary]) call.mockRejectedValue(refusal('NOT_FOUND', 404));
    const hook = await start();
    if (action === 'delete') {
      const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
      act(() => hook.result.current.askDelete(nov, group, 1, null));
      await act(async () => { alert.mock.calls[0][2]![1].onPress!(); });
      alert.mockRestore();
    } else await act(() => hook.result.current[action](nov));
    expect(hook.onGone).toHaveBeenCalledWith('nov');
    expect(hook.result.current.failure).toBeNull();
    expect(hook.result.current.again).toBeNull();
    expect(hook.ids()).toEqual(['old', 'oct']);
  });
  it.each(['importAgain', 'original', 'summary', 'delete'] as const)('is not meant by a 404 Fynora did not send, as while it restarts: %s', async (action) => {
    const restarting = Object.assign(new Error('Request failed'), { isAxiosError: true, response: { status: 404, data: {} } });
    for (const call of [api.reimport, api.remove, api.downloadFile, api.downloadSummary]) call.mockRejectedValue(restarting);
    const hook = await start();
    if (action === 'delete') {
      const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
      act(() => hook.result.current.askDelete(nov, group, 1, null));
      await act(async () => { alert.mock.calls[0][2]![1].onPress!(); });
      alert.mockRestore();
    } else await act(() => hook.result.current[action](nov));
    expect(hook.onGone).not.toHaveBeenCalled();
    expect(hook.result.current.failure ?? hook.result.current.again?.error).toBeTruthy();
    expect(hook.ids()).toEqual(['nov', 'old', 'oct']);
  });
});

it('opens Import for a new statement', async () => {
  const { result, onClose } = await start();
  act(() => result.current.importStatement());
  expect(onClose).toHaveBeenCalled();
  expect(mockTabs).toHaveBeenCalledWith('Import');
});
