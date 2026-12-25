import { test, type Page } from '@playwright/test';

/** The new home page's own root element. */
export const ROOT = '[data-home-film]';
/**
 * How far late fonts may move a page WebKit has put back after a reload, in px. Seen on the CI
 * machine: 54 at 1440x860 and 104 at 390x800. WebKit there puts the page back before the fonts
 * have arrived, with the page laid out in the fallback font and taller, and keeps what is on the
 * screen where it is as the fonts come, which leaves the reader that far from their place.
 */
export const FONT_DRIFT = 150;
/**
 * The same for Chromium, in px. Since the page's file carries its first rules (task 24), Chromium
 * too lays the page out, in the stand-in fonts, and puts it back before the fonts have arrived.
 * Seen on a Mac in every one of 12 runs at 1440x860: 5000 became 4997 as the first font came, the
 * prerendered page still in place, with no section and no block on the screen changing its place
 * or its height, only the boxes of the words themselves. At 390x800 the page stayed at 5000. With
 * the stylesheet linked from the head again, the same build stayed at 5000 at 1440x860.
 */
export const FONT_NUDGE = 10;

/**
 * The motion switch a visitor can reach: in the bar on a wide screen, in the menu on a narrower
 * one, which is opened first. The other copy is not drawn and has no role to find.
 */
export async function motionSwitch(page: Page) {
  const menu = page.locator(`${ROOT} header .hf-menu`);
  if (await menu.locator('summary').isVisible()) {
    const isOpen = await menu.evaluate((el) => (el as HTMLDetailsElement).open);
    if (!isOpen) await menu.locator('summary').click();
  }
  return page.getByRole('switch', { name: 'Motion' });
}

export interface Opened {
  /** Console errors, script errors, blocked scripts and requests to other hosts, as they happen. */
  problems: string[];
}

/**
 * Opens a page of the built site as a visitor who is not signed in, with no offer live unless
 * the test hands some in (`offers`, shaped like the server's own answer). Handed in as a promise,
 * the offers are a slow answer: the page is opened without them, and they arrive when the test
 * settles the promise.
 *
 * The page makes two API calls. Both are answered here, so no server is needed and nothing leaves
 * this machine: any request to another host is refused and reported.
 */
export async function open(page: Page, path = '/', script = true, offers: unknown[] | Promise<unknown[]> = []): Promise<Opened> {
  const slow = !Array.isArray(offers);
  const problems: string[] = [];
  const here = new URL(test.info().project.use.baseURL!).origin;
  const answered = (url: string) => url.includes('/api/v1/');

  page.on('console', (message) => {
    if (message.type() === 'error' && !answered(message.location().url)) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`script error: ${error.message}`));

  await page.route(
    (url) => url.origin !== here && url.protocol.startsWith('http'),
    (route) => {
      problems.push(`asked another host: ${route.request().url()}`);
      return route.abort();
    },
  );
  await page.route('**/api/v1/**', (route) => {
    problems.push(`unexpected API call: ${route.request().url()}`);
    return route.fulfill({ status: 404, json: { success: false, message: 'Not answered by this test.' } });
  });
  // What a visitor with no session gets: the silent sign-in check is refused.
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({ status: 401, json: { success: false, message: 'Please sign in again.', errorCode: 'AUTH_TOKEN_EXPIRED' } }),
  );
  await page.route('**/api/v1/billing/offers', async (route) => {
    const data = await offers;
    // The test may be over before a slow answer is let through.
    await route.fulfill({ json: { success: true, data } }).catch(() => {});
  });

  // Not stopped by the page's content security policy, and reports what the policy stops.
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const list = ((window as unknown as { blockedByPolicy?: string[] }).blockedByPolicy ??= []);
      list.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });

  await page.goto(path);
  if (script) {
    // React has taken over the prerendered page once its elements carry React's own keys.
    await page.waitForFunction((root) => {
      const el = document.querySelector(root);
      return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
    }, ROOT);
    // With an answer still held back the network is never quiet.
    if (!slow) await page.waitForLoadState('networkidle');
    await page.evaluate(() =>
      document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))),
    );
  } else {
    // With scripts off the page cannot be asked when its fonts are in: a promise made inside it
    // never settles. The load event has waited for the stylesheet; the fonts get a fixed moment.
    await page.waitForTimeout(500);
  }
  if (script) {
    const blocked = await page.evaluate(() => (window as unknown as { blockedByPolicy?: string[] }).blockedByPolicy ?? []);
    problems.push(...blocked.map((entry) => `blocked by the content security policy: ${entry}`));
  }
  return { problems };
}
