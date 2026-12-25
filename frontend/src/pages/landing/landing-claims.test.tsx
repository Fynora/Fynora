import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Landing from '../Landing';
import { describeLandingClaims } from './landing-claims.shared';

// The rules themselves live in landing-claims.shared.tsx. This file runs them for the home page.
describeLandingClaims(
  'home page',
  () => {
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>,
    );
  },
  { purchaseLabel: /import a statement/i },
);
