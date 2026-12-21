import { expect, test } from '@playwright/test';
import { createAdmin, type TestUser } from '../../fixtures/accounts';
import { ADMIN_APP } from '../../fixtures/config';
import { query } from '../../fixtures/db';
import { signIn } from '../../fixtures/test';
import type { Page } from '@playwright/test';

/**
 * One admin after another in the same browser, with no page load in between. The component tests
 * (admin-portal/src/App.accountChange.test.tsx) cover each way a session can end; these two are what
 * only a browser shows: the real sign-out and sign-in screens, and the message between two tabs.
 */
test.describe('one admin after another, with no page load', () => {
  /** createAdmin() gives every admin the same name, which is the one thing these tests tell them by. */
  async function adminNamed(fullName: string): Promise<TestUser> {
    const admin = await createAdmin(fullName.toLowerCase());
    await query('update users set full_name = $1 where id = $2', [fullName, admin.id]);
    return { ...admin, fullName };
  }

  /** signIn() without its page load: from the sign-in page the portal itself went to. */
  async function signInFromHere(page: Page, admin: TestUser) {
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel(/email|phone/i).first().fill(admin.email);
    await page.getByLabel(/password/i).first().fill(admin.password);
    // Anchored: the login page also has "Sign in with a passkey".
    await page.getByRole('button', { name: /^(sign in|log in)$/i }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
  }

  const asksForUsers = (page: Page) =>
    page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/api/v1/admin/users') && r.ok(), { timeout: 15_000 });

  test('the next admin on the same tab loads their own data from the server', async ({ page }) => {
    const first = await adminNamed('First');
    const second = await adminNamed('Second');
    await signIn(page, ADMIN_APP, first.email, first.password);
    const firstAsked = asksForUsers(page);
    await page.getByRole('link', { name: 'Users', exact: true }).click();
    await firstAsked;

    await page.getByRole('button', { name: 'Log out' }).click();
    // Listening from before the sign-in: it may lead straight back to the page signed out from.
    const secondAsked = asksForUsers(page);
    await signInFromHere(page, second);
    await page.getByRole('link', { name: 'Users', exact: true }).click();

    await secondAsked;
    await expect(page.getByText(second.fullName, { exact: true }).first()).toBeVisible();
  });

  test('a tab left open by the last admin moves to whoever signs in on another', async ({ page, context }) => {
    const first = await adminNamed('First');
    const second = await adminNamed('Second');
    await signIn(page, ADMIN_APP, first.email, first.password);
    const left = await context.newPage();
    await left.goto(`${ADMIN_APP}/settings`);
    const signedInAs = left.locator('aside');
    await expect(signedInAs).toContainText(first.fullName);
    await left.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'Log out' }).click();
    await signInFromHere(page, second);

    await expect(signedInAs).toContainText(second.fullName);
    await expect(left).toHaveURL(/\/settings/);
    await expect(page).not.toHaveURL(/\/login/);
  });
});
