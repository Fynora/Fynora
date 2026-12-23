import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Landing from '../Landing';
import { describeLandingClaims } from './landing-claims.shared';

// The rules themselves live in landing-claims.shared.tsx, so the redesigned home page
// (home/home-claims.test.tsx) is held to the same ones. This file runs them for the page that
// ships today, which has every section the rules know about.
describeLandingClaims(
  'landing page',
  () => {
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>
    );
  },
  {
    purchaseLabel: /start free|get started|subscribe|buy|upgrade now/i,
    has: { beforeAfter: true, capabilities: true, security: true, comparison: true },
  }
);
