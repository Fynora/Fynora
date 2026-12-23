import { afterEach, describe, expect, it, vi } from 'vitest';
import { motionOff, onMotionChoice, setMotionOff } from './motionChoice';

describe('the visitor’s choice about movement', () => {
  afterEach(() => {
    setMotionOff(false);
    vi.restoreAllMocks();
  });

  it('starts with movement on', () => {
    expect(motionOff()).toBe(false);
  });

  // "This visit only": nothing is written to the browser, so no legal page has anything to say.
  it('keeps the choice in memory only', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = document.cookie;
    setMotionOff(true);
    expect(motionOff()).toBe(true);
    expect(set).not.toHaveBeenCalled();
    expect(document.cookie).toBe(cookie);
  });

  it('tells whoever is listening, once for each change', () => {
    const heard = vi.fn();
    const stop = onMotionChoice(heard);
    setMotionOff(true);
    setMotionOff(true);
    expect(heard).toHaveBeenCalledTimes(1);
    setMotionOff(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    setMotionOff(true);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('still tells the others when one listener throws', () => {
    const heard = vi.fn();
    const stopBroken = onMotionChoice(() => {
      throw new Error('broken listener');
    });
    const stop = onMotionChoice(heard);
    expect(() => setMotionOff(true)).not.toThrow();
    expect(heard).toHaveBeenCalledTimes(1);
    stopBroken();
    stop();
  });
});
