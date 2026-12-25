import { describe, expect, it } from 'vitest';
import {
  askFyn, faq, hero, home, importSection, signInAssurances, trustStrip,
} from './landing-config';

/** Every string reachable in the copy, with the sentence builders called on sample amounts. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return strings((value as (a: string, b: string) => unknown)('₹1', '₹2'));
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('wording of the home page film', () => {
  const all = strings(home);

  it('has one sign-up label, the same one the bank pages use', () => {
    expect(hero.primaryCta).toBe('Import a statement');
    expect(home).not.toHaveProperty('cta');
  });

  it('names the four steps of the film in order', () => {
    expect(home.steps).toEqual(['Upload', 'Check', 'Sort', 'See']);
  });

  it('writes a count out of a total, and names the bar', () => {
    expect(home.counters.outOf('6', '12')).toBe('6 of 12');
    expect(home.names.bar).toBe('Where the money went');
  });

  it('builds the kept sentence from the two amounts', () => {
    expect(home.see.kept('₹51,613', '₹1,24,812')).toBe('You kept ₹51,613 of the ₹1,24,812 that came in.');
  });

  // Some payments wait for the visitor to sort (learning.footnote says so on this same page), so
  // the Sort heading must not say "every".
  it('does not promise that every payment gets sorted', () => {
    expect(home.sortHeading).toBe('Then it sorts the payments.');
    for (const s of all) expect(s, s).not.toMatch(/\bevery payment\b/i);
  });

  it('uses no long dash', () => {
    for (const s of all) expect(s, s).not.toMatch(/[\u2013\u2014]/);
  });

  it('makes none of the claims the public page may not make', () => {
    for (const s of all) expect(s, s).not.toMatch(/free forever|most popular|\bpremium\b/i);
  });

  it('holds no empty string and no stray space', () => {
    expect(all.length).toBeGreaterThan(40);
    for (const s of all) expect(s, JSON.stringify(s)).toBe(s.trim());
    for (const s of all) expect(s.length).toBeGreaterThan(0);
  });
});

describe('reframed landing copy', () => {
  it('gives the trust strip exactly three commitments', () => {
    expect(trustStrip).toHaveLength(3);
    trustStrip.forEach((line) => expect(line.length).toBeGreaterThan(10));
  });

  it('backs the lead story with four proof cards', () => {
    expect(importSection.proofs).toHaveLength(4);
    importSection.proofs.forEach((p) => {
      expect(p.title.length).toBeGreaterThan(0);
      expect(p.body.length).toBeGreaterThan(0);
    });
  });

  it('shows the four real Ask Fyn example prompts, one per chat tool', () => {
    // FynWidget.tsx carries exactly these four; each maps to a real tool
    // (GET_BALANCE, GET_RECENT_TRANSACTIONS_SUMMARY, GET_SPEND_BY_CATEGORY, GET_BUDGET_STATUS).
    expect(askFyn.examples).toEqual([
      "What's my balance?",
      'What did I spend this month?',
      'How much did I spend on Dining?',
      'How are my budgets doing?',
    ]);
  });

  it('names the AI vendor in the FAQ answer that says a question leaves Fynora', () => {
    const aiAnswer = faq.items.find(([q]) => /AI on my data/i.test(q));
    expect(aiAnswer?.[1]).toMatch(/Anthropic/);
    expect(aiAnswer?.[1]).toMatch(/Importing a statement does not send it/i);
    // All three AI uses the privacy policy lists, not only Ask Fyn.
    expect(aiAnswer?.[1]).toMatch(/In the app, the AI insights on the Insights page are written by Anthropic's Claude/i);
    expect(aiAnswer?.[1]).toMatch(/add a transaction by hand/i);
  });
});

describe('sign-in page ticks', () => {
  it('are lines the home page already makes, so they are checked in one place', () => {
    expect(signInAssurances).toEqual([
      'No transaction is added until you confirm',
      'Never asks for your bank password',
    ]);
    expect(hero.assurances).toContain(signInAssurances[0]);
    expect(trustStrip).toContain(signInAssurances[1]);
  });
});
