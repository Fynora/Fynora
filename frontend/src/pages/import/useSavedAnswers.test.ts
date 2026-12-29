import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { importApi, type ReviewAnswers } from '../../api/endpoints';
import { aRow, aSection } from '../../test/importData';
import { checkReducer, startCheck, type CheckState } from './importState';
import { useSavedAnswers } from './useSavedAnswers';

vi.mock('../../api/endpoints', () => ({ importApi: { saveAnswers: vi.fn() } }));
const save = vi.mocked(importApi.saveAnswers);

const first = startCheck({ sections: [aSection([aRow('A'), aRow('B'), aRow('C')])], accounts: [] });
const tick = (state: CheckState, index: number) => checkReducer(state, { type: 'tick', section: 0, index, include: !state.sections[0].review.included[index] });
const a = tick(first, 0);
const ab = tick(a, 1);
const abc = tick(ab, 2);

const onChangedElsewhere = vi.fn();
interface Props { sessionId: string | null; state: CheckState | null; revision: number }
const draw = (over: Partial<Props> = {}) => renderHook((p: Props) => useSavedAnswers({ ...p, onChangedElsewhere }), {
  initialProps: { sessionId: 's', state: first, revision: 0, ...over },
});
type View = ReturnType<typeof draw>;
const show = (view: View, state: CheckState, revision = 0) => view.rerender({ sessionId: 's', state, revision });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** What was sent: the revision, and the positions unticked. */
const sent = () => save.mock.calls.map(([, answers]: Parameters<typeof importApi.saveAnswers>) => [answers.revision, ...answers.sections[0].rows.map((r) => r.position)]);
const failsWith = (status?: number, errorCode?: string) => (status ? { response: { status, data: { errorCode } } } : new Error('offline'));
function held() {
  let resolve: (v: { revision: number }) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  save.mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
  return { resolve: (revision: number) => resolve({ revision }), reject: (e: unknown) => reject(e) };
}

beforeEach(() => {
  vi.useFakeTimers();
  save.mockReset();
  save.mockImplementation((_, answers) => Promise.resolve({ revision: answers.revision + 1 }));
  onChangedElsewhere.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe('useSavedAnswers', () => {
  it('saves nothing until something changes', async () => {
    const view = draw();
    show(view, first);
    await wait(5000);
    expect(save).not.toHaveBeenCalled();
    expect(view.result.current.status).toBe('idle');
  });

  it('two changes within a second are one save, with the later answers', async () => {
    const view = draw({ revision: 7 });
    show(view, a, 7);
    await wait(600);
    show(view, ab, 7);
    await wait(999);
    expect(save).not.toHaveBeenCalled();
    await wait(1);
    expect(sent()).toEqual([[7, 0, 1]]);
    expect(view.result.current.status).toBe('saved');
  });

  it('a change during a save goes after it, with the new revision', async () => {
    const reply = held();
    const view = draw();
    show(view, a);
    await wait(1000);
    show(view, ab);
    await wait(3000);
    expect(sent()).toEqual([[0, 0]]);
    expect(view.result.current.status).toBe('saving');
    await act(async () => { reply.resolve(1); });
    expect(sent()).toEqual([[0, 0], [1, 0, 1]]);
  });

  it('a change undone before it was sent is not sent', async () => {
    const view = draw();
    show(view, a);
    show(view, first);
    await wait(2000);
    expect(save).not.toHaveBeenCalled();
  });

  it('a failure is shown and tried again after 5, 15 and then every 60 seconds', async () => {
    save.mockRejectedValue(failsWith(500));
    const view = draw();
    show(view, a);
    await wait(1000);
    expect(view.result.current.status).toBe('failed');
    for (const [seconds, calls] of [[5, 2], [15, 3], [60, 4], [60, 5]]) {
      await wait(seconds * 1000 - 1);
      expect(save).toHaveBeenCalledTimes(calls - 1);
      await wait(1);
      expect(save).toHaveBeenCalledTimes(calls);
    }
    save.mockResolvedValue({ revision: 1 });
    await wait(60_000);
    expect(view.result.current.status).toBe('saved');
  });

  it('after a lost reply the same save goes again first, at once on the next change, then the newer answers', async () => {
    save.mockRejectedValueOnce(failsWith());
    const view = draw();
    show(view, a);
    await wait(1000);
    show(view, ab);
    await wait(0);
    expect(sent()).toEqual([[0, 0], [0, 0], [1, 0, 1]]);
    expect(view.result.current.status).toBe('saved');
  });

  it('a save the server refused is not repeated: the newer answers go instead', async () => {
    save.mockRejectedValueOnce(failsWith(400));
    const view = draw();
    show(view, a);
    await wait(1000);
    show(view, ab);
    await wait(0);
    expect(sent()).toEqual([[0, 0], [0, 0, 1]]);
  });

  it('another tab: says so once and sends nothing more until the page is loaded again', async () => {
    save.mockRejectedValueOnce(failsWith(409, 'IMPORT_028'));
    const view = draw();
    show(view, a);
    await wait(1000);
    show(view, ab);
    await wait(120_000);
    expect(view.result.current.status).toBe('changed-elsewhere');
    expect(onChangedElsewhere).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    show(view, a, 5);
    expect(view.result.current.status).toBe('idle');
    show(view, abc, 5);
    await wait(1000);
    expect(sent()[1]).toEqual([5, 0, 1, 2]);
  });

  it.each([404, 405])('a server without it (%i): stays quiet for good', async (status) => {
    save.mockRejectedValue(failsWith(status));
    const view = draw();
    show(view, a);
    await wait(1000);
    show(view, ab);
    await wait(120_000);
    expect(view.result.current.status).toBe('idle');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('sends at once when the tab is hidden, and when the page is left', async () => {
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const view = draw();
    show(view, a);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(sent()).toEqual([[0, 0]]);
    // The page may be closing: this one has to outlive it.
    expect(save.mock.calls[0][2]).toBe(true);
    hidden.mockRestore();
    await wait(0);
    show(view, ab);
    view.unmount();
    expect(sent()).toEqual([[0, 0], [1, 0, 1]]);
  });

  it('left during a save, the last answers still go once', async () => {
    const reply = held();
    const view = draw();
    show(view, a);
    await wait(1000);
    show(view, ab);
    view.unmount();
    await act(async () => { reply.resolve(1); });
    expect(sent()).toEqual([[0, 0], [1, 0, 1]]);
    await wait(120_000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('after stop() a late failure changes nothing and nothing more is sent', async () => {
    const reply = held();
    const view = draw();
    show(view, a);
    await wait(1000);
    act(() => view.result.current.stop());
    await act(async () => { reply.reject(failsWith()); });
    expect(view.result.current.status).not.toBe('failed');
    show(view, ab);
    await wait(120_000);
    view.unmount();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('when Add did not work, saving goes on from the right revision', async () => {
    const reply = held();
    const view = draw();
    show(view, a);
    await wait(1000);
    act(() => view.result.current.stop());
    await act(async () => { reply.resolve(1); });
    show(view, ab);
    act(() => view.result.current.resume());
    await wait(1000);
    expect(sent()).toEqual([[0, 0], [1, 0, 1]]);
  });

  it('without a session there are no saves', async () => {
    const view = draw({ sessionId: null });
    view.rerender({ sessionId: null, state: a, revision: 0 });
    await wait(5000);
    expect(save).not.toHaveBeenCalled();
  });
});
