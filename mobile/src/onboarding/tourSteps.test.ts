import { TOUR_STEPS } from './tourSteps';

describe('TOUR_STEPS', () => {
  it('has the five steps in order, adding a statement second', () => {
    expect(TOUR_STEPS.map((s) => [s.key, s.tab])).toEqual([
      ['home', 'Home'], ['import', 'Home'], ['transactions', 'Transactions'],
      ['insights', 'Insights'], ['more', 'More'],
    ]);
    expect(TOUR_STEPS[1].title).toBe('Add your first statement');
    expect(TOUR_STEPS[1].body).toBe(
      'Tap + and choose a PDF or CSV statement from your bank. You check the transactions before anything is added.');
  });

  it('gives every step an icon', () => {
    for (const s of TOUR_STEPS) expect(s.icon).toMatch(/^[a-z-]+$/);
  });

  it('offers "Add a statement" on the statement step only', () => {
    expect(TOUR_STEPS.map((s) => s.action?.label ?? null)).toEqual([null, 'Add a statement', null, null, null]);
  });
});
