import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { importApi, importJobsApi, type ImportJobProgress } from '../../api/endpoints';
import { SERVER_FAILURE_MESSAGE, UNREAD_LAYOUT_MESSAGE, UNSUPPORTED_FILE_MESSAGE, importFailureMessage } from '../../api/importFailureMessages';
import { HELD_PASSWORD_BACKGROUND_MS, MAX_FILE_BYTES, useStatementUpload } from './useStatementUpload';

vi.mock('../../api/endpoints', () => ({
  importApi: { stagePdf: vi.fn(), stageCsv: vi.fn() },
  importJobsApi: { availability: vi.fn(), submit: vi.fn(), recent: vi.fn() },
}));
const stagePdf = vi.mocked(importApi.stagePdf);
const stageCsv = vi.mocked(importApi.stageCsv);
const jobs = vi.mocked(importJobsApi);

const file = (name = 'november.pdf', size?: number) => {
  const f = new File(['x'], name);
  if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
  return f;
};
const refused = (errorCode?: string, over: { status?: number; message?: string; userActionRequired?: boolean; details?: unknown } = {}) => {
  const { status = 422, ...data } = over;
  return { response: { status, data: { errorCode, ...data } } };
};
const staged = (over = {}) => ({ sessionId: 's1', staging: null, ...over }) as never;
const job = (jobId: string, status: ImportJobProgress['status'], createdAt = '2026-12-27T10:00:00Z') => ({ jobId, status, createdAt }) as ImportJobProgress;

const onReady = vi.fn();
const onFileChosen = vi.fn();
function draw(followOnOpen = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useStatementUpload({ onReady, onFileChosen, followOnOpen }), { wrapper });
}
/** With a queue, and able to keep a password. */
async function open({ queue = false, keeps = false, followOnOpen = false } = {}) {
  jobs.availability.mockResolvedValue({ asyncImportAvailable: queue, savePasswordAvailable: keeps });
  const { result } = draw(followOnOpen);
  await act(async () => {});
  return result;
}
type Hook = Awaited<ReturnType<typeof open>>;
const choose = (hook: Hook, ...files: File[]) => act(async () => { hook.current.choose(files); });
const answer = (hook: Hook, password: string, keep = false) => act(async () => { hook.current.submitPassword(password, keep); });

beforeEach(() => {
  vi.resetAllMocks();
  stagePdf.mockResolvedValue(staged());
  stageCsv.mockResolvedValue(staged());
  jobs.submit.mockResolvedValue({ jobId: 'j1', statusUrl: '' });
  jobs.recent.mockResolvedValue([]);
});
afterEach(() => { vi.useRealTimers(); });

describe('choosing a file', () => {
  it('a PDF is sent at once, with no password question', async () => {
    const hook = await open();
    await choose(hook, file());
    expect(stagePdf).toHaveBeenCalledWith(expect.any(File), expect.any(Function), undefined);
    expect(onReady).toHaveBeenCalledWith('s1');
  });

  it('goes to the queue where there is one, a CSV too', async () => {
    const hook = await open({ queue: true });
    await choose(hook, file('november.csv'));
    expect(jobs.submit).toHaveBeenCalledWith(expect.any(File), expect.any(Function), undefined);
    expect(hook.current.state).toEqual({ kind: 'job', jobId: 'j1', over: false });
  });

  it('10 MB exactly is sent; one byte more is refused before any request, with its size', async () => {
    const hook = await open();
    await choose(hook, file('big.pdf', MAX_FILE_BYTES + 1));
    expect(stagePdf).not.toHaveBeenCalled();
    expect(hook.current.state).toMatchObject({ kind: 'refused', title: 'This file is too big', message: 'big.pdf is 10.1 MB. Files can be up to 10 MB. Nothing was uploaded.', again: null });
    await choose(hook, file('fits.pdf', MAX_FILE_BYTES));
    expect(stagePdf).toHaveBeenCalledTimes(1);
  });

  it('an empty file and a .jpg are refused before any request', async () => {
    const hook = await open();
    await choose(hook, file('empty.csv', 0));
    expect(hook.current.state).toMatchObject({ kind: 'refused', message: importFailureMessage('IMPORT_021') });
    await choose(hook, file('photo.jpg'));
    expect(hook.current.state).toMatchObject({ kind: 'refused', message: UNSUPPORTED_FILE_MESSAGE });
    expect(stageCsv).not.toHaveBeenCalled();
  });

  it('two files: neither is sent', async () => {
    const hook = await open();
    await choose(hook, file('a.pdf'), file('b.pdf'));
    expect(hook.current.state).toMatchObject({ kind: 'refused', message: 'One statement at a time. Choose one file.' });
    expect(stagePdf).not.toHaveBeenCalled();
  });

  it('a file dropped while one is uploading, or being read, is ignored', async () => {
    let finish: (v: never) => void = () => {};
    stagePdf.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const hook = await open();
    await choose(hook, file('first.pdf'));
    expect(hook.current.state).toMatchObject({ kind: 'uploading', fileName: 'first.pdf', percent: 0 });
    await choose(hook, file('second.pdf'));
    expect(stagePdf).toHaveBeenCalledTimes(1);
    await act(async () => { finish(staged()); });
    const queued = await open({ queue: true });
    await choose(queued, file());
    await choose(queued, file());
    expect(jobs.submit).toHaveBeenCalledTimes(1);
    act(() => queued.current.jobEnded(job('j1', 'HELD_FOR_REVIEW')));
    expect(queued.current.state).toEqual({ kind: 'job', jobId: 'j1', over: 'held' });
    await choose(queued, file());
    expect(jobs.submit).toHaveBeenCalledTimes(2);
  });

  it('says a file was chosen once, before any check', async () => {
    const hook = await open();
    await choose(hook, file('photo.jpg'));
    await choose(hook, file());
    expect(onFileChosen).toHaveBeenCalledTimes(1);
  });

  it('a job that ended is counted again, so how many are with our team is right', async () => {
    const counted = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    const hook = await open({ queue: true });
    await choose(hook, file());
    counted.mockClear();
    act(() => hook.current.jobEnded(job('j1', 'HELD_FOR_REVIEW')));
    expect(counted).toHaveBeenCalledWith({ queryKey: ['import-jobs-recent'] });
    counted.mockRestore();
  });

  it('a cancelled job goes back to the start', async () => {
    const hook = await open({ queue: true });
    await choose(hook, file());
    act(() => hook.current.jobEnded(job('j1', 'CANCELLED')));
    expect(hook.current.state).toEqual({ kind: 'choose' });
  });

  it('an answer that arrives after starting over is dropped', async () => {
    let finish: (v: never) => void = () => {};
    stagePdf.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const hook = await open();
    await choose(hook, file());
    act(() => hook.current.reset());
    await act(async () => { finish(staged()); });
    expect(onReady).not.toHaveBeenCalled();
    expect(hook.current.state).toEqual({ kind: 'choose' });
  });
});

describe('a locked PDF', () => {
  it.each([[true, 'submit'], [false, 'stagePdf']])('IMPORT_008 opens the password question with the same file (queue: %s)', async (queue) => {
    (queue ? jobs.submit : stagePdf).mockRejectedValueOnce(refused('IMPORT_008'));
    const hook = await open({ queue });
    const locked = file();
    await choose(hook, locked);
    expect(hook.current.state).toEqual({ kind: 'locked', file: locked, wrong: false, busy: false });
  });

  it('a wrong password keeps the file and says so; the right one goes on', async () => {
    stagePdf.mockRejectedValueOnce(refused('IMPORT_008')).mockRejectedValueOnce(refused('IMPORT_009'));
    const hook = await open();
    const locked = file();
    await choose(hook, locked);
    await answer(hook, 'no');
    expect(hook.current.state).toEqual({ kind: 'locked', file: locked, wrong: true, busy: false });
    await answer(hook, 'yes');
    expect(stagePdf).toHaveBeenLastCalledWith(locked, expect.any(Function), 'yes');
    expect(onReady).toHaveBeenCalledWith('s1');
  });

  it('an unticked keep box sends the password on the direct path only; a ticked one to the queue', async () => {
    jobs.submit.mockRejectedValueOnce(refused('IMPORT_008'));
    const hook = await open({ queue: true, keeps: true });
    expect(hook.current.canKeepPassword).toBe(true);
    await choose(hook, file());
    await answer(hook, 'secret');
    expect(jobs.submit).toHaveBeenCalledTimes(1);
    expect(stagePdf).toHaveBeenCalledTimes(1);

    jobs.submit.mockRejectedValueOnce(refused('IMPORT_008')).mockResolvedValueOnce({ jobId: 'j2', statusUrl: '', passwordSaved: false });
    act(() => hook.current.reset());
    await choose(hook, file());
    await answer(hook, 'secret', true);
    expect(jobs.submit).toHaveBeenLastCalledWith(expect.any(File), expect.any(Function), { password: 'secret' });
    expect(hook.current.passwordNotKept).toBe(true);
  });

  it('where keeping is refused, it stops offering it and sends the file once without', async () => {
    jobs.submit.mockRejectedValue(refused('IMPORT_008'));
    const hook = await open({ queue: true, keeps: true });
    await choose(hook, file());
    await answer(hook, 'secret', true);
    expect(jobs.submit).toHaveBeenCalledTimes(2);
    expect(stagePdf).toHaveBeenCalledTimes(1);
    expect(hook.current.canKeepPassword).toBe(false);
    expect(onReady).toHaveBeenCalledWith('s1');
  });

  it('a layout we do not know: offers to send it for review with the password just typed', async () => {
    jobs.submit.mockRejectedValueOnce(refused('IMPORT_008'));
    stagePdf.mockRejectedValueOnce(refused('IMPORT_007', { details: { looksLikeAStatement: true } }));
    const hook = await open({ queue: true, keeps: true });
    const locked = file();
    await choose(hook, locked);
    await answer(hook, 'secret');
    expect(hook.current.state).toEqual({ kind: 'review-offer', file: locked, busy: false });
    await act(async () => { hook.current.sendForReview(); });
    expect(jobs.submit).toHaveBeenLastCalledWith(locked, expect.any(Function), { password: 'secret' });
    expect(hook.current.state).toMatchObject({ kind: 'job' });
  });

  it('a held upload remembers its password until 5 minutes in the background', async () => {
    stagePdf.mockRejectedValueOnce(refused('IMPORT_008')).mockResolvedValueOnce(staged({ heldForReviewJobId: 'held' }));
    const hook = await open();
    await choose(hook, file());
    await answer(hook, 'secret');
    expect(hook.current.state).toEqual({ kind: 'job', jobId: 'held', over: false });
    expect(hook.current.heldPassword).toBe('secret');
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    const show = (v: DocumentVisibilityState) => act(() => { visibility.mockReturnValue(v); document.dispatchEvent(new Event('visibilitychange')); });
    show('hidden');
    act(() => { vi.advanceTimersByTime(HELD_PASSWORD_BACKGROUND_MS - 1); });
    show('visible');
    act(() => { vi.advanceTimersByTime(HELD_PASSWORD_BACKGROUND_MS); });
    expect(hook.current.heldPassword).toBe('secret');
    show('hidden');
    act(() => { vi.advanceTimersByTime(HELD_PASSWORD_BACKGROUND_MS); });
    expect(hook.current.heldPassword).toBeNull();
    visibility.mockRestore();
  });

  it('the held password goes with any other file, and when told to', async () => {
    const hook = await open();
    for (const forget of [() => hook.current.forgetHeldPassword(), () => hook.current.reset()]) {
      stagePdf.mockRejectedValueOnce(refused('IMPORT_008')).mockResolvedValueOnce(staged({ heldForReviewJobId: 'held' }));
      await choose(hook, file());
      await answer(hook, 'secret');
      expect(hook.current.heldPassword).toBe('secret');
      act(forget);
      expect(hook.current.heldPassword).toBeNull();
      act(() => hook.current.reset());
    }
  });
});

describe('a refusal', () => {
  it('no connection: the existing message, and again holds the same file', async () => {
    stagePdf.mockRejectedValueOnce(new Error('offline'));
    const hook = await open();
    const same = file();
    await choose(hook, same);
    expect(hook.current.state).toMatchObject({
      kind: 'refused', message: "We couldn't upload your statement. Check your internet connection and try again.", ask: null, again: same,
    });
  });

  it.each([
    ['a scan', refused('IMPORT_010', { userActionRequired: true }), { message: importFailureMessage('IMPORT_010'), title: 'This looks like a scanned copy', amber: true, ask: 'REFUSED', again: null }],
    ['busy', refused('IMPORT_006', { status: 503 }), { message: importFailureMessage('IMPORT_006'), ask: null, again: expect.any(File) }],
    ['a server failure with no words', refused(undefined, { status: 502 }), { message: SERVER_FAILURE_MESSAGE, ask: null, again: expect.any(File) }],
    ["the server's own words", refused('IMPORT_099', { message: 'Its own words.' }), { message: 'Its own words.', ask: 'REFUSED' }],
    ['no words at all', refused(), { message: "We couldn't read this PDF. Download a fresh copy from your bank and try again.", ask: null }],
    ['an unread layout with no offer to make', refused('IMPORT_001', { details: { looksLikeAStatement: true } }), { message: UNREAD_LAYOUT_MESSAGE, ask: 'REFUSED' }],
    ['a plan limit', refused('ENTITLEMENT_003', { message: 'Too long.' }), { message: 'Too long.', upgrade: true }],
  ])('%s', async (_, error, expected) => {
    stagePdf.mockRejectedValueOnce(error);
    const hook = await open();
    await choose(hook, file());
    expect(hook.current.state).toMatchObject({ kind: 'refused', ...expected });
  });
});

describe('after a refresh', () => {
  const running = [job('old', 'PARSING', '2026-12-27T09:00:00Z'), job('held', 'HELD_FOR_REVIEW', '2026-12-27T12:00:00Z'), job('new', 'QUEUED', '2026-12-27T11:00:00Z')];

  it('it follows the newest statement still being read', async () => {
    jobs.recent.mockResolvedValue(running);
    const hook = await open({ queue: true, followOnOpen: true });
    await waitFor(() => expect(hook.current.state).toEqual({ kind: 'job', jobId: 'new', over: false }));
  });

  it('but not when the page was opened to retry, continue or import again', async () => {
    jobs.recent.mockResolvedValue(running);
    const hook = await open({ queue: true });
    expect(jobs.recent).not.toHaveBeenCalled();
    expect(hook.current.state).toEqual({ kind: 'choose' });
  });

  it('nor over a file chosen meanwhile, nor when nothing is being read', async () => {
    let list: (v: ImportJobProgress[]) => void = () => {};
    jobs.recent.mockReturnValueOnce(new Promise((r) => { list = r; }));
    const hook = await open({ followOnOpen: true });
    await choose(hook, file('photo.jpg'));
    await act(async () => { list(running); });
    expect(hook.current.state.kind).toBe('refused');
    jobs.recent.mockResolvedValueOnce([running[1]]);
    expect((await open({ followOnOpen: true })).current.state).toEqual({ kind: 'choose' });
  });
});
