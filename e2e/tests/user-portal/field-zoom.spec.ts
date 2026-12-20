import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures/test';
import { FIVE_ROW_STATEMENT } from '../../fixtures/statements';

/**
 * iPhone and iPad Safari zoom in when a field with text under 16px is tapped. index.css raises
 * every field to 16px on touch screens; this opens the pages as a phone and measures them. It also
 * checks that the larger text does not push a page wider than the screen.
 */
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

async function problems(page: Page, route: string): Promise<string[]> {
  await page.goto(route);
  await page.waitForLoadState('networkidle');
  return page.evaluate((at) => {
    const found = [...document.querySelectorAll<HTMLElement>('input, textarea, select')]
      .filter((el) => !['checkbox', 'radio', 'range', 'file', 'color', 'hidden'].includes((el as HTMLInputElement).type))
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${at}: ${el.tagName.toLowerCase()} "${el.id || el.getAttribute('aria-label') || el.className}" is ${getComputedStyle(el).fontSize}`);
    const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    return extra > 0 ? [...found, `${at}: page is ${extra}px wider than the screen`] : found;
  }, route);
}

test('this browser counts as a touch screen', async ({ page }) => {
  await page.goto('/auth');
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  await expect(page.locator('#auth-entry-identifier')).toBeVisible();
});

test('no field on a signed-out page makes an iPhone zoom in', async ({ page }) => {
  const failures: string[] = [];
  for (const route of ['/auth', '/forgot-password', '/reset-password?token=e2e', '/contact', '/help']) failures.push(...await problems(page, route));
  expect(failures).toEqual([]);
});

test('no field on a signed-in page makes an iPhone zoom in', async ({ userPage, api, allowConsoleErrors }) => {
  test.setTimeout(180_000);
  allowConsoleErrors('Insights requests AI narration, which a free-plan account is refused by design');
  await api.importStatement(FIVE_ROW_STATEMENT, { accountName: 'Primary' });
  const failures: string[] = [];
  for (const route of [
    '/app', '/app/import', '/app/financial-memory', '/app/accounts', '/app/transactions', '/app/statements',
    '/app/budgets', '/app/goals', '/app/investments', '/app/reports', '/app/money-review',
    '/app/reports/advanced', '/app/insights', '/app/profile', '/app/settings', '/app/billing',
    '/app/referrals', '/app/support',
  ]) failures.push(...await problems(userPage, route));
  expect(failures).toEqual([]);
});
