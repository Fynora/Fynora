import { describe, expect, it } from 'vitest';
import { homeCopy } from './homeCopy';

/** Every string reachable in the copy, with the one sentence builder called on sample amounts. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return strings((value as (a: string, b: string) => unknown)('₹1', '₹2'));
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('new wording for the home page', () => {
  const all = strings(homeCopy);

  it('has one sign-up label and the four step names', () => {
    expect(homeCopy.cta).toBe('Import a statement');
    expect(homeCopy.steps).toEqual(['Upload', 'Check', 'Sort', 'See']);
  });

  it('writes a count out of a total, and names the bar', () => {
    expect(homeCopy.counters.outOf('6', '12')).toBe('6 of 12');
    expect(homeCopy.names.bar).toBe('Where the money went');
  });

  it('builds the kept sentence from the two amounts', () => {
    expect(homeCopy.see.kept('₹51,613', '₹1,24,812')).toBe('You kept ₹51,613 of the ₹1,24,812 that came in.');
  });

  // Some payments wait for the visitor to sort (learning.footnote in landing-config.ts says so on
  // this same page), so the Sort heading must not say "every".
  it('does not promise that every payment gets sorted', () => {
    expect(homeCopy.sortHeading).toBe('Then it sorts the payments.');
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
