import { afterEach, describe, expect, it, vi } from 'vitest';
import { filmStep, onFilmStep, setFilmStep } from './filmStep';

describe('the step the film is at', () => {
  afterEach(() => setFilmStep(0));

  it('starts at the first step', () => {
    expect(filmStep()).toBe(0);
  });

  it('tells a listener of each change, and of nothing else', () => {
    const heard = vi.fn();
    const stop = onFilmStep(heard);
    setFilmStep(2);
    expect(filmStep()).toBe(2);
    expect(heard).toHaveBeenCalledTimes(1);
    // The same step again is no change.
    setFilmStep(2);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    setFilmStep(3);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(filmStep()).toBe(3);
  });

  it('tells the other listeners when one of them fails', () => {
    const stopBad = onFilmStep(() => {
      throw new Error('broken');
    });
    const heard = vi.fn();
    const stop = onFilmStep(heard);
    expect(() => setFilmStep(1)).not.toThrow();
    expect(heard).toHaveBeenCalledTimes(1);
    stopBad();
    stop();
  });
});
