import type { SplitPart } from '../api/endpoints';
import { reimbursementLine } from './reimbursement';

// Every name and amount here is invented.
const part = (overrides: Partial<SplitPart> = {}): SplitPart => ({
  partId: 'p-e', personKey: 'name:qzx tech', label: 'Qzx Tech', amount: 2400, parts: 1, counted: 2400, paid: 0, left: 2400,
  letGo: false, payments: [], cashOnPersonPage: 0, letGoOnPersonPage: 0, ...overrides,
});

describe('reimbursementLine (People Part 12)', () => {
  it('says what is still waiting', () => {
    expect(reimbursementLine(part())).toBe('Reimbursable · waiting ₹2,400');
    expect(reimbursementLine(part({ paid: 1000, left: 1400 }))).toBe('Reimbursable · waiting ₹1,400');
  });

  it('says what was paid back', () => {
    expect(reimbursementLine(part({ paid: 2400, left: 0 }))).toBe('Reimbursed ₹2,400');
  });

  it('says not reimbursed, and what was paid before the rest was not', () => {
    expect(reimbursementLine(part({ letGo: true, counted: 0, left: 0 }))).toBe('Not reimbursed');
    expect(reimbursementLine(part({ letGo: true, paid: 1000, counted: 1000, left: 0 })))
      .toBe('Reimbursed ₹1,000 · rest not reimbursed');
  });
});
