import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import Terms from './Terms';

describe('Terms', () => {
  it('describes only Free and Plus -- Premium is hidden from the UI (owner decision, 2026-09-22)', () => {
    render(
      <MemoryRouter>
        <Terms />
      </MemoryRouter>
    );
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/premium/i);
    expect(text).toMatch(/Fynora offers Free and Plus plans/i);
  });

  // The Terms once said Fynora used no third-party AI on financial data, while Ask Fyn, the
  // Insights summary and hand-typed category suggestions all went to Anthropic -- a contradiction
  // with the Privacy Policy, found in review.
  it('names the three features that use Anthropic, and never claims no third-party AI is used', () => {
    render(
      <MemoryRouter>
        <Terms />
      </MemoryRouter>
    );
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/does not use third-party AI\s+services/i);
    // AI insights (the month story and "Why?") replaced the Insights summary (AI insights spec §8.4).
    expect(text).toMatch(/Anthropic's Claude: Ask Fyn, when you type a question or attach a screenshot, AI insights on the Insights page, and category suggestions/i);
  });

  // The numbers are SealedPassService's: 3 passes a month, 30 days to open, 3 rewards a year, 60 days from a payer.
  it('states the rules of passes and friend codes, and numbers its sections in order', () => {
    render(
      <MemoryRouter>
        <Terms />
      </MemoryRouter>
    );
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toMatch(/up to 3 passes in a calendar month/);
    expect(text).toMatch(/Each link can be used by one person, within 30 days/);
    expect(text).toMatch(/friend gets 30 days of Plus free, starting when their first statement is saved/);
    expect(text).toMatch(/you get 30 days of Plus free too, for at most 3 passes in any 12 months/);
    expect(text).toMatch(/If you already pay for Plus when you make the pass, your friend gets 60 days/);
    expect(text).toMatch(/ends by itself\. You are not charged/);
    expect(text).toMatch(/each need a verified phone number/);
    expect(text).toMatch(/no cash value/);
    expect(text).toMatch(/each time 7 people you referred have paid for Plus/);
    const numbers = [...document.querySelectorAll('h2')].map((h) => /^(\d+)\. /.exec(h.textContent ?? '')?.[1]).filter(Boolean).map(Number);
    expect(numbers).toEqual(Array.from({ length: 18 }, (_, n) => n + 1));
  });
});
