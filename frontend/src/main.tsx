// First, before anything that reads the address as it loads. See the file for why.
import './lib/normalizeLocation';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initMonitoring } from './lib/monitoring';
import { stopFieldZoom } from './lib/noFieldZoom';
import { dropNotFoundDocumentText } from './lib/notFoundDocument';
import { captureSignupAttribution } from './lib/signupAttribution';
import { replaceStoredEmails } from './lib/storedEmails';
import { whenStylesAreIn } from './lib/stylesReady';
// Before index.css, so the @font-face rules precede the stylesheet that names the families.
import './fonts';
import './index.css';

// Before render, so an error thrown during the very first mount is still captured. A no-op unless
// VITE_SENTRY_DSN is set, which is why it is safe to call unconditionally here.
initMonitoring();

// Before render, so it is in place before any field can be tapped. iPhone and iPad only.
stopFieldZoom();

// Before render: the first page's effects then write over the defaults, never the other way round.
dropNotFoundDocumentText();

// Before render and before any in-app navigation: where this tab's visit came from (the referring
// host and the link's utm tags), kept in sessionStorage for the sign-up that may end it. See the
// file for what is and is not kept.
captureSignupAttribution(window);

// Before render: components read these values as they first render.
replaceStoredEmails();

// At once on every page but the new home page, whose file links the full stylesheet at its end.
// See the file for why the app waits for that one.
whenStylesAreIn(document, () => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
