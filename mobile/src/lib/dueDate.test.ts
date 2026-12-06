import { latestDueDate } from './dueDate';

describe('latestDueDate (Part 13)', () => {
  it('is the same day ten years on', () => {
    expect(latestDueDate('2026-12-06')).toBe('2036-12-06');
  });
  it('is 28 Feb ten years on from 29 Feb, as the server counts it', () => {
    expect(latestDueDate('2028-02-29')).toBe('2038-02-28');
  });
});
