import { expect, test } from '@playwright/test';
import { inPage, outsideScreen, scrollsSideways } from './geometry';
import { ROOT, open } from './open';

/**
 * "Get the app" in the header. On a wide screen it is the last item of the bar and opens a panel
 * with both stores' QR codes and badges, from any point of the page. Below 1000px the bar has no
 * links, and the menu carries the two badges with no codes: a phone cannot scan its own screen.
 */
const GET_APP = `${ROOT} .hf-header-nav .hf-getapp`;
const PANEL = `${GET_APP} .hf-getapp-panel`;
const MENU = `${ROOT} header .hf-menu`;
const PLAY = 'Get it on Google Play';
const APPLE = 'Download on the App Store';

/** The pictures under `selector` that have not arrived, or are drawn at a size other than their own shape. */
function badPictures(selector: string): string[] {
  return [...document.querySelectorAll<HTMLImageElement>(`${selector} img`)].flatMap((img) => {
    const box = img.getBoundingClientRect();
    if (!img.complete || img.naturalWidth === 0) return [`not loaded: ${img.alt}`];
    const drawn = box.width / box.height;
    const own = img.naturalWidth / img.naturalHeight;
    return Math.abs(drawn - own) > 0.02 ? [`out of shape: ${img.alt} (${drawn.toFixed(2)} for ${own.toFixed(2)})`] : [];
  });
}

/** The gap between each store's code and the link that holds its badge, and how far their left edges differ. */
function codeAndBadge(selector: string): { gap: number; left: number }[] {
  return [...document.querySelectorAll(`${selector} .hf-stores > div`)].map((unit) => {
    const code = unit.querySelector(':scope > img')!.getBoundingClientRect();
    const badge = unit.querySelector('a')!.getBoundingClientRect();
    return { gap: Math.round(badge.top - code.bottom), left: Math.round(Math.abs(badge.left - code.left)) };
  });
}

for (const [width, height] of [
  [1000, 700],
  [1024, 768],
  [1079, 800],
  [1080, 800],
  [1440, 860],
] as const) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('"Get the app" opens both stores under the bar and closes again', async ({ page }) => {
      const { problems } = await open(page);
      const button = page.locator(`${GET_APP} summary`);
      const panel = page.locator(PANEL);

      await expect(button).toHaveText('Get the app');
      await expect(panel).toBeHidden();
      const bar = page.locator(`${ROOT} .hf-header-bar`);
      expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth), 'px of the bar’s things that do not fit in it').toBeLessThanOrEqual(0);
      expect(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);

      await button.click();
      await expect(panel).toBeVisible();
      await expect(panel.getByText('Scan with your phone camera')).toBeVisible();
      for (const name of [PLAY, APPLE]) {
        const link = panel.getByRole('link', { name });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('target', '_blank');
      }
      await expect(panel.getByRole('link', { name: PLAY })).toHaveAttribute('href', /play\.google\.com\/store\/apps\/details\?id=.*utm_term%3Dheader/);
      await expect(panel.getByRole('link', { name: APPLE })).toHaveAttribute('href', /^https:\/\/apps\.apple\.com\//);
      await expect(panel.locator('img')).toHaveCount(4);
      // The pictures are lazy and were in a closed panel: they are fetched now.
      await expect.poll(() => inPage(page, badPictures, PANEL), { timeout: 8000 }).toEqual([]);
      const codes = await panel.locator('.hf-stores > div > img').evaluateAll((imgs) => imgs.map((img) => Math.round(img.getBoundingClientRect().width)));
      expect(codes, 'the width of each QR code, in px').toEqual([128, 128]);
      // Each badge sits right under its own code, flush with its left edge.
      for (const { gap, left } of await inPage(page, codeAndBadge, PANEL)) {
        expect(gap, 'px between a code and its badge').toBeGreaterThanOrEqual(8);
        expect(gap, 'px between a code and its badge').toBeLessThanOrEqual(16);
        expect(left, 'px between the left edges of a code and its badge').toBeLessThanOrEqual(1);
      }
      expect(await inPage(page, outsideScreen, `${PANEL}, ${PANEL} img, ${PANEL} a`), 'off the screen').toEqual([]);
      expect(await inPage(page, scrollsSideways), 'the page scrolls sideways with the panel open').toBe(false);

      // Escape closes it and gives focus back to the button.
      await panel.getByRole('link', { name: PLAY }).focus();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(button).toBeFocused();

      // The keyboard opens it. Focus moving between its own links leaves it open; focus moving on
      // to the next thing in the bar closes it. (Focus is moved by script: Safari's Tab key skips
      // links unless a system setting says otherwise.)
      await page.keyboard.press('Enter');
      await expect(panel).toBeVisible();
      await panel.getByRole('link', { name: PLAY }).focus();
      await panel.getByRole('link', { name: APPLE }).focus();
      await expect(panel).toBeVisible();
      await page.locator(`${ROOT} .hf-header-signin`).focus();
      await expect(panel).toBeHidden();

      // A press anywhere else on the page closes it.
      await button.click();
      await expect(panel).toBeVisible();
      await page.mouse.click(30, height - 30); // the bottom-left corner: the panel is not over it
      await expect(panel).toBeHidden();

      // And so does a second press on the button.
      await button.click();
      await expect(panel).toBeVisible();
      await button.click();
      await expect(panel).toBeHidden();

      expect(problems, 'errors while the page loaded').toEqual([]);
    });

    test('it is there at the bottom of the page as well', async ({ page }) => {
      await open(page);
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      const button = page.locator(`${GET_APP} summary`);
      await expect(button).toBeInViewport();
      await button.click();
      await expect(page.locator(PANEL)).toBeVisible();
      expect(await inPage(page, outsideScreen, `${PANEL}, ${PANEL} img`), 'off the screen').toEqual([]);
    });
  });
}

for (const [width, height] of [
  [320, 640],
  [390, 800],
  [999, 700],
] as const) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('the menu has both store badges and no codes', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(GET_APP)).toBeHidden();

      await page.locator(`${MENU} summary`).click();
      const panel = page.locator(`${MENU} .hf-menu-panel`);
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('link', { name: PLAY })).toHaveAttribute('href', /utm_term%3Dheader/);
      await expect(panel.getByRole('link', { name: APPLE })).toHaveAttribute('href', /^https:\/\/apps\.apple\.com\//);
      await expect(panel.locator('.hf-stores img')).toHaveCount(2);
      await expect.poll(() => inPage(page, badPictures, `${MENU} .hf-menu-panel`), { timeout: 8000 }).toEqual([]);
      expect(await inPage(page, outsideScreen, `${MENU} .hf-menu-panel a, ${MENU} .hf-menu-panel img`), 'off the screen').toEqual([]);
      const heights = await panel.locator('.hf-stores a').evaluateAll((links) => links.map((a) => Math.round(a.getBoundingClientRect().height)));
      for (const px of heights) expect(px, 'the height of a store link, in px').toBeGreaterThanOrEqual(44);
      expect(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);
      expect(problems, 'errors while the page loaded').toEqual([]);
    });
  });
}
