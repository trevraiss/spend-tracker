// SPDX-License-Identifier: AGPL-3.0-only

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

async function addAccount(page: Page, name: string): Promise<void> {
  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: 'Add account' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Currency').selectOption('AUD');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name })).toBeVisible();
}

async function upload(page: Page, account: string, fileName: string, csv: string): Promise<void> {
  await page.getByRole('link', { name: 'Imports' }).click();
  await page.getByRole('link', { name: 'Import a file' }).click();
  await page.getByLabel('Account').selectOption(`${account} (AUD)`);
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
