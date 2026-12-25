import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import TrustSecurity from './TrustSecurity';

describe('TrustSecurity', () => {
  it('does not say Premium -- it is hidden from the UI (owner decision, 2026-09-22)', () => {
    render(
      <MemoryRouter>
        <TrustSecurity />
      </MemoryRouter>
    );
    expect(document.body.textContent ?? '').not.toMatch(/premium/i);
  });

  it("matches the Privacy Policy on Fyn's log, and claims no unlimited use or instant switch", () => {
    render(
      <MemoryRouter>
        <TrustSecurity />
      </MemoryRouter>
    );
    const t = (document.body.textContent ?? '').replace(/\s+/g, ' ');
    expect(t).toMatch(/Questions you tap are answered without AI and have no daily limit/);
    expect(t).toMatch(/Plus has no daily limit, within fair use/);
    expect(t).toMatch(/what it was asked for, the figures it returned, and how the call performed/);
    expect(t).not.toMatch(/instantly/);
  });
});
