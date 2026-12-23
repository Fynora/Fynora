import { beforeEach, describe, expect, it } from 'vitest';
import { createLoop, type Clock } from './loop';

/** A clock whose frames the test fires by hand. */
function fakeClock() {
  let next = 1;
  const waiting = new Map<number, (t: number) => void>();
  const clock = {
    y: 0,
    now: () => 0,
    raf(cb: (t: number) => void) {
      waiting.set(next, cb);
      return next++;
    },
    caf(id: number) {
      waiting.delete(id);
    },
    scrollY: () => clock.y,
    /** Runs every frame that is waiting, as the browser would at time `t`. */
    fire(t: number) {
      const due = [...waiting.values()];
      waiting.clear();
      for (const cb of due) cb(t);
    },
    pending: () => waiting.size,
  };
  return clock satisfies Clock;
}

describe('createLoop', () => {
  let clock: ReturnType<typeof fakeClock>;
  beforeEach(() => {
    clock = fakeClock();
  });

  it('clamps a long gap, so a sleeping laptop does not jump', () => {
    const seen: number[] = [];
    const loop = createLoop(clock, (f) => seen.push(f.dt));
    loop.start();
    clock.fire(0);
    clock.fire(16);
    clock.fire(60_016);
    expect(seen[1]).toBe(16);
    expect(seen[2]).toBe(50);
  });

  it('requests one frame at a time and none after stop', () => {
    const loop = createLoop(clock, () => {});
    loop.start();
    loop.start();
    expect(clock.pending()).toBe(1);
    expect(loop.running()).toBe(true);
    clock.fire(0);
    expect(clock.pending()).toBe(1);
    loop.stop();
    expect(clock.pending()).toBe(0);
    expect(loop.running()).toBe(false);
  });

  it('starts where the page is, not at the top', () => {
    clock.y = 900;
    const seen: number[] = [];
    const loop = createLoop(clock, (f) => seen.push(f.y));
    loop.start();
    clock.fire(0);
    expect(seen).toEqual([900]);
  });

  it('trails the scroll: part of the way each frame, by how long the frame took', () => {
    const seen: number[] = [];
    const loop = createLoop(clock, (f) => seen.push(f.y));
    loop.start();
    clock.fire(0);
    clock.y = 100;
    clock.fire(16);
    expect(seen[1]).toBeCloseTo(100 * (1 - Math.exp(-16 / 85)), 10);
    clock.fire(101); // 85ms later: 1 - 1/e of what was left
    expect(seen[2]).toBeCloseTo(seen[1] + (100 - seen[1]) * (1 - Math.exp(-50 / 85)), 10);
  });

  it('lands exactly on the scroll once within 0.3px of it', () => {
    const seen: number[] = [];
    const loop = createLoop(clock, (f) => seen.push(f.y));
    loop.start();
    clock.fire(0);
    clock.y = 0.29;
    clock.fire(16);
    expect(seen[1]).toBe(0.29);
    clock.y = 300;
    for (let t = 32; t < 3000; t += 16) clock.fire(t);
    expect(seen[seen.length - 1]).toBe(300);
  });

  it('hands the frame its time', () => {
    const seen: number[] = [];
    const loop = createLoop(clock, (f) => seen.push(f.t));
    loop.start();
    clock.fire(5);
    clock.fire(21);
    expect(seen).toEqual([5, 21]);
  });

  it('does not run again when the frame itself stops it', () => {
    let frames = 0;
    const loop = createLoop(clock, () => {
      frames += 1;
      loop.stop();
    });
    loop.start();
    clock.fire(0);
    expect(clock.pending()).toBe(0);
    clock.fire(16);
    expect(frames).toBe(1);
  });

  it('keeps running after a frame that throws', () => {
    let frames = 0;
    const loop = createLoop(clock, () => {
      frames += 1;
      if (frames === 1) throw new Error('one bad frame');
    });
    loop.start();
    expect(() => clock.fire(0)).toThrow('one bad frame');
    expect(clock.pending()).toBe(1);
    clock.fire(16);
    expect(frames).toBe(2);
  });

  it('starts afresh after a stop: the first frame is short, wherever the clock is', () => {
    const seen: number[] = [];
    const loop = createLoop(clock, (f) => seen.push(f.dt));
    loop.start();
    clock.fire(0);
    loop.stop();
    loop.start();
    clock.fire(90_000);
    expect(seen).toEqual([16, 16]);
  });
});
