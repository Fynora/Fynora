import { act, fireEvent, render, screen as view, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { importJobsApi, type ImportJobProgress } from '../../api/endpoints';
import { detail, HELD_LABEL, label } from '../../lib/importJob';
import { primeReduceTransparency } from '../../lib/useReduceTransparency';
import { expectHaptics } from '../../test/haptics';
import { UnfinishedUploads } from './UnfinishedUploads';

jest.mock('../../api/endpoints', () => ({ importJobsApi: { recent: jest.fn(), dismiss: jest.fn(), progress: jest.fn(), addHeldPassword: jest.fn() } }));
const jobs = jest.mocked(importJobsApi);

const job = (over: Partial<ImportJobProgress> = {}): ImportJobProgress => ({
  jobId: 'job-1', fileName: 'statement.pdf', status: 'FAILED', userStatus: 'FAILED', rowsTotal: 191, rowsProcessed: 191,
  createdAt: '2026-10-03T14:18:58Z', startedAt: null, finishedAt: null, importSessionId: null, error: null, correlationId: null, ...over,
});
const held = (over: Partial<ImportJobProgress> = {}) => job({ jobId: 'job-held', status: 'HELD_FOR_TRUST_REVIEW', userStatus: 'HELD_FOR_REVIEW', fileName: 'held.pdf', ...over });
const locked = (over: Partial<ImportJobProgress> = {}) => held({
  jobId: 'job-locked', fileName: 'locked.pdf', lockedHold: { lockedWithoutPassword: true, canAddPassword: true, passwordNeededBy: null, reviewDueAt: null }, ...over,
});
const onUploadAnother = jest.fn();

function show(openedBy?: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const ui = (at?: number) => <QueryClientProvider client={client}><UnfinishedUploads openedBy={at} onUploadAnother={onUploadAnother} /></QueryClientProvider>;
  const { rerender } = render(ui(openedBy));
  return (at?: number) => rerender(ui(at));
}
const settle = () => act(async () => {});
// The app asks this once at launch. Answered mid-test, it swaps every panel for glass, and an element already found is gone.
beforeAll(() => act(async () => primeReduceTransparency()));
beforeEach(() => { jest.clearAllMocks(); jobs.recent.mockReset(); jobs.dismiss.mockReset(); jobs.addHeldPassword.mockReset(); });

describe('the closed card', () => {
  it('says how many are not finished and which needs its password, and opens', async () => {
    jobs.recent.mockResolvedValue([job(), held(), locked()]);
    show();
    const head = await view.findByRole('button', { name: "3 uploads aren't finished. One needs its password" });
    expect(head).toBeCollapsed();
    expect(view.queryByText('held.pdf')).toBeNull();
    fireEvent.press(head);
    expect(head).toBeExpanded();
    expect(view.getByText('held.pdf')).toBeOnTheScreen();
  });
  it.each([
    [[job()], "1 upload isn't finished"],
    [[locked()], "1 upload isn't finished. It needs its password"],
    [[locked(), locked({ jobId: 'b' })], "2 uploads aren't finished. 2 need their passwords"],
  ])('counts', async (list, name) => {
    jobs.recent.mockResolvedValue(list);
    show();
    expect(await view.findByRole('button', { name })).toBeOnTheScreen();
  });
  it('opens for a push, also one that arrives after it was closed by hand, and reads the list again', async () => {
    jobs.recent.mockResolvedValue([held()]);
    const again = show(1);
    expect(await view.findByText('held.pdf')).toBeOnTheScreen();
    fireEvent.press(view.getByRole('button', { name: "1 upload isn't finished" }));
    expect(view.queryByText('held.pdf')).toBeNull();
    again(1);
    expect(view.queryByText('held.pdf')).toBeNull();
    const before = jobs.recent.mock.calls.length;
    again(2);
    expect(view.getByText('held.pdf')).toBeOnTheScreen();
    await waitFor(() => expect(jobs.recent.mock.calls.length).toBeGreaterThan(before));
  });
  it.each([['none', []], ['only finished ones', [job({ status: 'COMPLETED', userStatus: 'COMPLETED' })]]])('is not there with %s', async (_, list) => {
    jobs.recent.mockResolvedValue(list);
    show(1);
    await settle();
    expect(view.toJSON()).toBeNull();
  });
  it('is not there when the uploads cannot load', async () => {
    jobs.recent.mockRejectedValue(new Error('offline'));
    show(1);
    await settle();
    expect(view.toJSON()).toBeNull();
  });
});

describe('an upload', () => {
  it('has the reason the server gives for a rejected one', async () => {
    jobs.recent.mockResolvedValue([job({ fileName: 'rejected.pdf', error: 'We could not read it accurately enough to import it.' })]);
    show(1);
    expect(await view.findByText('rejected.pdf')).toBeOnTheScreen();
    expect(view.getByText(/Couldn't finish, 3 Oct 2026/)).toBeOnTheScreen();
    expect(view.getByText('We could not read it accurately enough to import it.')).toBeOnTheScreen();
  });
  it('never fails without a reason', async () => {
    jobs.recent.mockResolvedValue([job()]);
    show(1);
    expect(await view.findByText("Fynora couldn't complete this import. Please try again.")).toBeOnTheScreen();
  });
  it('is said to be checked while it is held', async () => {
    jobs.recent.mockResolvedValue([held()]);
    show(1);
    expect(await view.findByText(detail(held())!)).toBeOnTheScreen();
    expect(view.getByText(label(held()), { exact: false })).toBeOnTheScreen();
  });
  it('can be dismissed once it failed', async () => {
    const failed = job({ jobId: 'job-failed', fileName: 'rejected.pdf' });
    jobs.recent.mockResolvedValueOnce([failed, held()]).mockResolvedValue([held()]);
    jobs.dismiss.mockResolvedValue(undefined);
    show();
    fireEvent.press(await view.findByRole('button', { name: "2 uploads aren't finished" }));
    fireEvent.press(view.getByLabelText('Dismiss rejected.pdf'));
    await waitFor(() => expect(view.queryByText('rejected.pdf')).not.toBeOnTheScreen());
    expect(jobs.dismiss).toHaveBeenCalledWith('job-failed');
    expect(view.getByText('held.pdf')).toBeOnTheScreen();
    expectHaptics({ success: 1 });
  });
  it('stays, and says so, when dismissing fails', async () => {
    jobs.recent.mockResolvedValue([job({ fileName: 'rejected.pdf' })]);
    jobs.dismiss.mockRejectedValue(new Error('network error'));
    show(1);
    fireEvent.press(await view.findByLabelText('Dismiss rejected.pdf'));
    expect(await view.findByText("We couldn't dismiss rejected.pdf. Please try again.")).toBeOnTheScreen();
    expect(view.getByText('rejected.pdf')).toBeOnTheScreen();
    expectHaptics({ error: 1 });
  });
  it('can be dismissed when cancelled, not while it is not over', async () => {
    jobs.recent.mockResolvedValue([held(), job({ jobId: 'r', status: 'PARSING', userStatus: 'PROCESSING', fileName: 'running.pdf' }), job({ jobId: 'c', status: 'CANCELLED', userStatus: 'CANCELLED', fileName: 'cancelled.csv' })]);
    show(1);
    expect(await view.findByLabelText('Dismiss cancelled.csv')).toBeOnTheScreen();
    expect(view.getAllByLabelText(/^Dismiss/)).toHaveLength(1);
  });
  it('offers a different statement only when its check is late', async () => {
    jobs.recent.mockResolvedValue([held({ jobId: 'late', fileName: 'overdue.pdf', holdOverdue: true }), held({ holdOverdue: false })]);
    show(1);
    fireEvent.press(await view.findByLabelText('Upload a different statement instead of overdue.pdf'));
    expect(onUploadAnother).toHaveBeenCalled();
    expect(view.queryByLabelText('Upload a different statement instead of held.pdf')).toBeNull();
  });
  it('whose review ran out says why, and can be uploaded again', async () => {
    const done = { status: 'COMPLETED', userStatus: 'COMPLETED' } as const;
    jobs.recent.mockResolvedValue([
      job({ ...done, jobId: 'x', fileName: 'expired.pdf', importSessionId: 's1', reviewState: 'EXPIRED' }),
      job({ ...done, jobId: 'o', fileName: 'open.pdf', importSessionId: 's2', reviewState: 'OPEN' }),
    ]);
    show(1);
    expect(await view.findByText(/Not imported/)).toBeOnTheScreen();
    expect(view.getByText(/nothing was imported/)).toBeOnTheScreen();
    expect(view.getByLabelText('Dismiss expired.pdf')).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText('Upload expired.pdf again'));
    expect(onUploadAnother).toHaveBeenCalled();
    expect(view.queryByText('open.pdf')).toBeNull();
  });
});

describe('a locked statement waiting for its password (V379)', () => {
  it('takes the password, and says it was added', async () => {
    const after = locked({ lockedHold: { lockedWithoutPassword: false, canAddPassword: false, passwordNeededBy: null, reviewDueAt: null } });
    jobs.recent.mockResolvedValue([locked()]);
    // The list read again after adding is the server's, which has the password by then.
    jobs.addHeldPassword.mockImplementation(async () => { jobs.recent.mockResolvedValue([after]); return after; });
    show(1);
    fireEvent.changeText(await view.findByLabelText('Statement password'), 'SYNTH-ROW-PW');
    fireEvent.press(view.getByRole('button', { name: 'Add password' }));
    await waitFor(() => expect(jobs.addHeldPassword).toHaveBeenCalledWith('job-locked', 'SYNTH-ROW-PW'));
    expect(await view.findByText(HELD_LABEL, { exact: false })).toBeOnTheScreen();
    expect(view.queryByLabelText('Statement password')).not.toBeOnTheScreen();
    expect(view.getByTestId('held-password-added')).toBeOnTheScreen();
  });
  it('offers no remembered password: there is none here', async () => {
    jobs.recent.mockResolvedValue([locked()]);
    show(1);
    expect(await view.findByLabelText('Statement password')).toBeOnTheScreen();
    expect(view.queryByText('Keep password for this check')).not.toBeOnTheScreen();
  });
  it('has no field while passwords cannot be taken', async () => {
    jobs.recent.mockResolvedValue([locked({ lockedHold: { lockedWithoutPassword: true, canAddPassword: false, passwordNeededBy: null, reviewDueAt: null } })]);
    show(1);
    expect(await view.findByText('Statement check on hold', { exact: false })).toBeOnTheScreen();
    expect(view.queryByLabelText('Statement password')).not.toBeOnTheScreen();
  });
});
