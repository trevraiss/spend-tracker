// SPDX-License-Identifier: AGPL-3.0-only

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

async function addAccount(page: Page, name: string, currency = 'AUD'): Promise<void> {
  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: 'Add account' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Currency').selectOption(currency);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name })).toBeVisible();
}

async function upload(page: Page, account: string, fileName: string, csv: string, currency = 'AUD'): Promise<void> {
  await page.getByRole('link', { name: 'Imports' }).click();
  await page.getByRole('link', { name: 'Import a file' }).click();
  await page.getByLabel('Account').selectOption(`${account} (${currency})`);
  await page.getByLabel('CSV file from your bank').setInputFiles({ name: fileName, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByRole('heading', { name: fileName })).toBeVisible();
}

// Like CBA's export: no header, and a sign on every amount.
const january = '28/01/2026,"-4.50","CAFE NEWTOWN","+995.50"\n30/01/2026,"-500.00","RENT PENDING","+495.50"\n31/01/2026,"+2,000.00","SALARY","+2495.50"\n';
const february = '30/01/2026,"-500.00","RENT PENDING","+495.50"\n31/01/2026,"-500.00","RENT PENDING.","-4.50"\n01/02/2026,"-12.00","BOOKS","-16.50"\nnot a date,"-1.00","BROKEN","0.00"\n';

test('an admin imports a file, checks the next one, and undoes it', async ({ page, signIn, uniqueName }) => {
  const account = uniqueName('Everyday');
  await signIn('admin');
  await addAccount(page, account);

  await upload(page, account, 'january.csv', january);
  await expect(page.getByText('Check that we understood the file.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'CAFE NEWTOWN' })).toBeVisible();
  await page.getByRole('button', { name: 'Read the file' }).click();
  await expect(page.getByRole('row', { name: 'CAFE NEWTOWN' })).toContainText('28 Jan 2026');
  await expect(page.getByRole('row', { name: 'SALARY' })).toContainText('$2,000.00');
  await page.getByRole('button', { name: 'Import 3 transactions' }).click();
  await expect(page.getByText('3 transactions imported')).toBeVisible();

  // The format is remembered. RENT PENDING on 30 January is already there, but it's in this file too, so the row after
  // it isn't a possible duplicate of it.
  await upload(page, account, 'february.csv', february);
  await expect(page.getByText('2 transactions to import')).toBeVisible();
  await expect(page.getByText('1 duplicate left out')).toBeVisible();
  await page.getByText("Rows that couldn't be read").click();
  await expect(page.getByText('Line 4:')).toBeVisible();
  await page.getByRole('button', { name: 'Import 2 transactions' }).click();

  await page.getByRole('button', { name: 'Undo import' }).click();
  await page.getByRole('button', { name: 'Delete them' }).click();
  await expect(page.getByText('This import was undone')).toBeVisible();
  await page.getByRole('link', { name: 'Imports' }).click();
  await expect(page.getByRole('row', { name: 'february.csv' }).filter({ hasText: account })).toContainText('Undone');
  await expect(page.getByRole('row', { name: 'january.csv' }).filter({ hasText: account })).toContainText('3 transactions imported');
});

test('imported transactions are listed, for one account or all of them', async ({ page, signIn, uniqueName }) => {
  const account = uniqueName('Listed');
  const empty = uniqueName('Empty');
  await signIn('admin');
  await addAccount(page, account);
  await addAccount(page, empty);
  // More than one page of 200: two a day.
  const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + Math.floor(i / 2))).toISOString().slice(0, 10).split('-').reverse().join('/');
  const csv = Array.from({ length: 210 }, (_, i) => `${day(i)},"-${String(i + 1)}.00","SHOP ${String(i + 1).padStart(3, '0')}","+5000.00"\n`).join('');
  await upload(page, account, 'many.csv', csv);
  await page.getByRole('button', { name: 'Read the file' }).click();
  await expect(page.getByRole('button', { name: 'Import 210 transactions' })).toBeVisible();

  // Not listed until the import is final.
  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: account, exact: true }).click();
  await expect(page.getByText('This account has no transactions yet.')).toBeVisible();
  await page.goBack();
  await page.goBack();
  await page.getByRole('button', { name: 'Import 210 transactions' }).click();
  await expect(page.getByText('210 transactions imported')).toBeVisible();

  await page.getByRole('link', { name: 'Transactions' }).click();
  await expect(page.getByRole('row', { name: 'SHOP 210' }).filter({ hasText: account })).toContainText('-$210.00');
  await page.getByLabel('Account').selectOption(account);
  await expect(page.getByRole('row')).toHaveCount(201);
  await expect(page.getByRole('row').nth(1)).toContainText('15 Apr 2025');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByRole('row')).toHaveCount(211);
  await expect(page.getByRole('row').last()).toContainText('SHOP 001');
  await expect(page.getByRole('button', { name: 'Show more' })).toBeHidden();

  await page.getByLabel('Account').selectOption(empty);
  await expect(page.getByText('This account has no transactions yet.')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('row', { name: 'SHOP 210' })).toBeVisible();
});

test('amounts in another currency are also shown in the base currency, if there is a rate', async ({ page, signIn, uniqueName }) => {
  await signIn('admin');
  for (const [currency, expected] of [['EUR', '≈ -$7.20 AUD'], ['VND', 'No exchange rate']] as const) {
    const account = uniqueName(currency);
    await addAccount(page, account, currency);
    await upload(page, account, `${currency}.csv`, january, currency);
    await page.getByRole('button', { name: 'Read the file' }).click();
    await page.getByRole('button', { name: 'Import 3 transactions' }).click();
    await expect(page.getByText('3 transactions imported')).toBeVisible();
    await page.getByRole('link', { name: 'Accounts' }).click();
    await page.getByRole('link', { name: account, exact: true }).click();
    await expect(page.getByRole('row', { name: 'CAFE NEWTOWN' })).toContainText(expected);
  }
});

test('a member can read the transactions', async ({ page, signIn }) => {
  await signIn('member', 'transactions');

  await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible();
  await expect(page.getByLabel('Account')).toHaveValue('');
});

test('a slow answer is explained, and then shown', async ({ page, signIn }) => {
  await page.route('**/api/transactions*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.continue();
  });
  await signIn('member', 'transactions');

  await expect(page.getByText('The database may be waking up')).toBeVisible();
  await expect(page.getByRole('status')).toBeHidden({ timeout: 10_000 });
  await expect(page.getByRole('alert')).toBeHidden();
});

test('a possible duplicate can be left out', async ({ page, signIn, uniqueName }) => {
  const account = uniqueName('Duplicates');
  await signIn('admin');
  await addAccount(page, account);
  await upload(page, account, 'pending.csv', january);
  await page.getByRole('button', { name: 'Read the file' }).click();
  await page.getByRole('button', { name: 'Import 3 transactions' }).click();
  await expect(page.getByRole('button', { name: 'Undo import' })).toBeVisible();

  await upload(page, account, 'settled.csv', '31/01/2026,"-500.00","RENT PENDING.","0.00"\n02/02/2026,"-7.00","TEA","0.00"\n');
  await page.getByRole('checkbox', { name: 'Leave out RENT PENDING., 31 Jan 2026' }).check();
  await page.getByRole('button', { name: 'Import 1 transaction', exact: true }).click();

  await expect(page.getByText('1 transaction imported')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'TEA' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'RENT PENDING.' })).toBeHidden();
});

test("a format that doesn't work can be corrected, or copied from another account", async ({ page, signIn, uniqueName }) => {
  const first = uniqueName('First');
  const second = uniqueName('Second');
  await signIn('admin');
  await addAccount(page, first);
  await addAccount(page, second);

  await upload(page, first, 'first.csv', january);
  await page.getByLabel('Dates are written like').selectOption('2026-01-31');
  await page.getByRole('button', { name: 'Read the file' }).click();
  await expect(page.getByText('No rows could be read with this format.')).toBeVisible();
  await expect(page.getByLabel('Dates are written like')).toHaveValue('yyyy-M-d');
  await page.getByLabel('Dates are written like').selectOption('31/01/2026 (day first)');
  await page.getByLabel('Balance (optional)').selectOption('None');
  await page.getByRole('button', { name: 'Read the file' }).click();
  await page.getByRole('button', { name: 'Import 3 transactions' }).click();
  await expect(page.getByRole('button', { name: 'Undo import' })).toBeVisible();

  await upload(page, second, 'second.csv', january);
  await expect(page.getByLabel('Balance (optional)')).toHaveValue('3');
  await page.getByLabel('Use the format of another account').selectOption(first);
  await expect(page.getByLabel('Balance (optional)')).toHaveValue('');
  await page.getByRole('button', { name: 'Cancel import' }).click();
  await expect(page.getByText('This import was cancelled.')).toBeVisible();
});

test("a file that isn't a CSV is refused with the reason", async ({ page, signIn, uniqueName }) => {
  const account = uniqueName('Wrong file');
  await signIn('admin');
  await addAccount(page, account);

  await upload(page, account, 'statement.csv', 'PK\u0003\u0004\u0000\u0000');

  await expect(page.getByText("This isn't a plain CSV file.")).toBeVisible();
});

test('a member has no way to import', async ({ page, signIn }) => {
  await signIn('member', 'imports');

  await expect(page.getByText('Only an admin can import files.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Imports' })).toBeHidden();
});
