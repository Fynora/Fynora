import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HomeFilm from '../../HomeFilm';
import { describeLandingClaims } from '../landing-claims.shared';

// The redesigned home page is held to every claims rule the page shipping today is held to. It
// has no before-and-after, capabilities or separate security section and no comparison table, so
// the rules about those sections' own copy do not run here.
describeLandingClaims(
  'new home page',
  () => {
    render(
      <MemoryRouter>
        <HomeFilm />
      </MemoryRouter>,
    );
  },
  {
    purchaseLabel: /import a statement/i,
    has: { beforeAfter: false, capabilities: false, security: false, comparison: false },
  },
);
