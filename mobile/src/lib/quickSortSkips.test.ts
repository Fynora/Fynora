import { transactionsApi } from '../api/endpoints';
import { quickSortSkipsSaved, saveQuickSortSkip } from './quickSortSkips';

jest.mock('../api/endpoints', () => ({ transactionsApi: { quickSortSkip: jest.fn() } }));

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
});
