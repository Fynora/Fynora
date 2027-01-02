import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTimeLimit } from './timeLimit';

describe('withTimeLimit', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('passes on the answer or the failure, and leaves no timer behind', async () => {
    await expect(withTimeLimit(Promise.resolve(5), 1_000)).resolves.toBe(5);
    await expect(withTimeLimit(Promise.reject(new Error('no')), 1_000)).rejects.toThrow('no');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up with the code for a request that timed out', async () => {
    const waiting = expect(withTimeLimit(new Promise(() => {}), 1_000)).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    await vi.advanceTimersByTimeAsync(1_000);
    await waiting;
  });
});
