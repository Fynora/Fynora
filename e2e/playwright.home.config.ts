import { defineConfig } from '@playwright/test';

/**
 * Browser checks for the new home page (frontend/src/pages/HomeFilm.tsx) at every screen size in
 * home/sizes.ts, in two engines.
 *
 * Kept apart from playwright.config.ts on purpose. That suite drives both web apps against a
 * running backend and a database. This one needs neither: it serves the web app's finished build
 * (`frontend/dist`, built with FINORA_HOME_FILM=true) the way Cloudflare Pages serves it, headers
 * included, and answers the page's two API calls itself. So there is no globalSetup here, and no
 * API or admin site is started.
 *
 * Build first, then run:
 *
 *     (in frontend/)  FINORA_HOME_FILM=true npm run build
 *     (in e2e/)       npm run test:home
 *
 * WebKit is here although the main suite leaves it out: the home page is the one page every
 * visitor on an iPhone sees before signing up, and its layout leans on newer CSS.
 */

/**
 * Set HOME_FILM_URL to check a server that is already running instead of the build, such as the
 * web app's dev server while fixing a layout (`FINORA_HOME_FILM=true npm run dev`). A dev server
 * sends no content security policy and no prerendered page, so a pass there is not the result:
 * the run against the build is.
 */
const elsewhere = process.env.HOME_FILM_URL;

export default defineConfig({
  testDir: './home',

  // A layout check either holds or it does not, so no retry locally. One in CI, where a slow
  // runner can time out a page load that has nothing to do with the page.
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  timeout: 60_000,

  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  outputDir: './test-results/home',

  use: {
    baseURL: elsewhere ?? 'http://localhost:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],

  webServer: elsewhere
    ? undefined
    : {
        command: 'npx wrangler pages dev dist --port 4173',
        cwd: '../frontend',
        url: 'http://localhost:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        // Its request log is a line per file per page load; only what it reports as wrong is shown.
        stdout: 'ignore',
        stderr: 'pipe',
        env: { WRANGLER_HIDE_BANNER: 'true' },
      },
});
