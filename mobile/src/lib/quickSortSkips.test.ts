import { transactionsApi } from '../api/endpoints';
import { SKIP_SAVE_WAIT_MS, quickSortSkipsSaved, saveQuickSortSkip } from './quickSortSkips';

jest.mock('../api/endpoints', () => ({ transactionsApi: { quickSortSkip: jest.fn(), quickSortWhoSkip: jest.fn() } }));

const skipApi = transactionsApi.quickSortSkip as jest.Mock;

/** Whether the promise has settled after the queued microtasks run. */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  void p.then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 0));
  return done;
}

describe('quickSortSkips', () => {
  it('waits for every skip taken so far, from any screen, and a failed one still settles', async () => {
    let first!: (v: { askAgainAt: string | null }) => void;
    let second!: (e: Error) => void;
    skipApi
      .mockReturnValueOnce(new Promise((r) => { first = r; }))
      .mockReturnValueOnce(new Promise((_, reject) => { second = reject; }));

    saveQuickSortSkip('vpa:a|EXPENSE', 'DASHBOARD');
    saveQuickSortSkip('vpa:b|EXPENSE');

    expect(skipApi).toHaveBeenCalledWith('vpa:a|EXPENSE', 'DASHBOARD');
    expect(skipApi).toHaveBeenCalledWith('vpa:b|EXPENSE', undefined);
    expect(await settled(quickSortSkipsSaved())).toBe(false);
    first({ askAgainAt: null });
    expect(await settled(quickSortSkipsSaved())).toBe(false);
    second(new Error('offline'));
    expect(await settled(quickSortSkipsSaved())).toBe(true);
  });

  it('stops waiting for a skip that never answers, so the next batch still loads', async () => {
    jest.useFakeTimers();
    try {
      skipApi.mockReturnValueOnce(new Promise(() => {}));
      saveQuickSortSkip('vpa:stalled|EXPENSE');
      let done = false;
      void quickSortSkipsSaved().then(() => { done = true; });
      await jest.advanceTimersByTimeAsync(SKIP_SAVE_WAIT_MS - 1);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('waits for a "Tell us who" skip too, which goes to its own endpoint', async () => {
    // A fresh copy of the module: the stalled skip of the test before never settles in this one.
    let fresh!: typeof import('./quickSortSkips');
    let api!: typeof transactionsApi;
    jest.isolateModules(() => {
      fresh = require('./quickSortSkips');
      api = require('../api/endpoints').transactionsApi;
    });
    let saved!: (v: { askAgainAt: string | null }) => void;
    (api.quickSortWhoSkip as jest.Mock).mockReturnValueOnce(new Promise((r) => { saved = r; }));

    fresh.saveWhoSkip('who:vpa:a');

    expect(api.quickSortWhoSkip).toHaveBeenCalledWith('who:vpa:a');
    expect(api.quickSortSkip).not.toHaveBeenCalled();
    expect(await settled(fresh.quickSortSkipsSaved())).toBe(false);
    saved({ askAgainAt: null });
    expect(await settled(fresh.quickSortSkipsSaved())).toBe(true);
  });
});
