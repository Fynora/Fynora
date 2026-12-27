import { afterEach, beforeEach, vi, type MockInstance } from 'vitest';

/**
 * Runs every test of the describe block it is called in on a clock that jumps 10 ms each time it
 * is read.
 *
 * Why: React hands its work to a scheduler, and the scheduler stops for the browser once the clock
 * says 5 ms have gone by. On a fast machine a draw and the effects after it fit in one go, so a
 * test can read focus, or start typing, the instant a new step is on screen. On a slow machine the
 * effects run a moment later, and a test that did not wait for them fails now and then. Main went
 * red this way on 2026-12-27. On this clock the scheduler holds every piece of work back until it
 * is overdue, so such a test fails on every run, on any machine.
 *
 * A test that fails only with this on is waiting for the wrong thing. Wait for what the next line
 * needs (focus having moved, a field being switched on, the text itself) rather than for the first
 * sign that the step has changed.
 *
 * It has no effect on a test that runs on fake timers, or that restores all mocks itself.
 */
export function slowClock(): void {
  let clock: MockInstance<typeof performance.now>;
  beforeEach(() => {
    let now = performance.now();
    clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 10));
  });
  afterEach(() => clock.mockRestore());
}
