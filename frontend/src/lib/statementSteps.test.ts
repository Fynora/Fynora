import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BANK_PAGES } from '../pages/bankPages';
import { BANK_STEPS, GENERAL_STEPS, downloadSteps, stepsForBank } from './statementSteps';

describe('the bank steps', () => {
  it('are the ones on the public bank pages, one entry for each page', () => {
    expect(BANK_STEPS.map((b) => b.slug)).toEqual(BANK_PAGES.map((p) => p.slug));
    for (const page of BANK_PAGES) {
      const own = BANK_STEPS.find((b) => b.slug === page.slug)!;
      expect(page.steps).toBe(own.steps);
      expect(page.sources).toBe(own.sources);
      expect([own.bankName, own.product]).toEqual([page.bankName, page.product]);
    }
  });

  it('go by the bank and the kind of account', () => {
    expect(stepsForBank('HDFC Bank', 'SAVINGS')).toBe(downloadSteps('hdfc-bank-statement').steps);
    expect(stepsForBank('HDFC Bank', 'CREDIT_CARD')).toBe(downloadSteps('hdfc-credit-card-statement').steps);
  });

  it('are general when the bank has none for that kind of account', () => {
    expect(stepsForBank('Axis Bank', 'SAVINGS')).toBe(GENERAL_STEPS);
    expect(stepsForBank('Canara Bank', 'SAVINGS')).toBe(GENERAL_STEPS);
    expect(stepsForBank('HDFC Bank', 'INVESTMENT')).toBe(GENERAL_STEPS);
    expect(stepsForBank('Some Other Bank', 'SAVINGS')).toBe(GENERAL_STEPS);
    expect(stepsForBank(null, 'SAVINGS')).toBe(GENERAL_STEPS);
  });

  it('do not bring the public pages with them', () => {
    expect(readFileSync('src/lib/statementSteps.ts', 'utf8')).not.toMatch(/from '\.\.\/pages/);
  });
});
