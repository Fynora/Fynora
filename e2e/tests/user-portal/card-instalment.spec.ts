import { test, expect } from '../../fixtures/test';
import type { Row } from '../../fixtures/statements';

/**
 * A card instalment row repeats part of an earlier purchase, and spending totals count both when
 * that purchase was imported too. The row is marked so a total that looks too high has an
 * explanation the user can find. This walks the whole seam: a real import, the flag the server
 * derives from the row's own words, and the ledger reading it.
 *
 * All narrations and amounts are invented.
 */
const ROWS: Row[] = [
  { date: '2026-06-03', description: 'SAMPLE STORE PURCHASE 4471', amount: 1200.0, type: 'DEBIT' },
  { date: '2026-06-05', description: 'FP EMI 02/06(EXCL TAX 49.40)', amount: 4000.0, type: 'DEBIT' },
  { date: '2026-06-05', description: 'INTEREST ON EMI', amount: 300.0, type: 'DEBIT' },
];

const NOTE = /a monthly instalment on an earlier card purchase/i;

test.describe('Card instalment rows', () => {
  test('an imported instalment is marked in the ledger, and the mark says what it means', async ({ api, userPage }) => {
    await api.importStatement(ROWS, { accountName: 'E2E Card' });

    await userPage.goto('/app/transactions');

    // One mark, on the instalment row only: its interest is new cost, and a purchase is a purchase.
    const list = userPage.getByRole('region', { name: 'Payments' });
    const marks = list.getByText('EMI instalment', { exact: true });
    await expect(marks).toHaveCount(1);
    await expect(marks).toHaveAttribute('title', NOTE);
    const row = list.getByRole('listitem').filter({ hasText: 'EMI instalment' }).getByRole('button', { expanded: false });

    await row.click();

    const details = userPage.getByLabel('Payment details');
    await expect(details.getByText('FP EMI 02/06(EXCL TAX 49.40)')).toBeVisible();
    await expect(details.getByText(NOTE)).toBeVisible();
  });
});
