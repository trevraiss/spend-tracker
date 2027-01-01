// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from './fixtures.ts';

test('an admin adds, edits, archives and restores an account', async ({ page, signIn, uniqueName }) => {
  const name = uniqueName('Everyday');
  const renamed = uniqueName('Renamed');
  await signIn('admin');
  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: 'Add account' }).click();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Enter a name.')).toBeVisible();
  await expect(page.getByText('Choose a currency.')).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Bank or institution').fill('Example Bank');
  await page.getByLabel('Type').selectOption('Credit card');
  await page.getByLabel('Currency').selectOption('EUR');
  await page.getByLabel('Opening balance (optional)').fill('-1,234.50');
  await page.getByLabel('Opening balance date').fill('2026-01-31');
  await page.getByRole('button', { name: 'Save' }).click();

  const row = page.getByRole('row', { name });
  await expect(row).toContainText('Example Bank');
  await expect(row).toContainText('Credit card');
  await expect(row).toContainText('-€1,234.50');
  await expect(row).toContainText('31 Jan 2026');

  await page.getByRole('link', { name: `Edit ${name}` }).click();
  await expect(page.getByLabel('Currency')).toHaveValue('EUR');
  await page.getByLabel('Name', { exact: true }).fill(renamed);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: renamed })).toContainText('-€1,234.50');

  await page.getByRole('button', { name: `Archive ${renamed}` }).click();
  await expect(page.getByRole('row', { name: renamed })).toBeHidden();
  await page.getByRole('checkbox', { name: 'Show archived' }).check();
  await page.getByRole('button', { name: `Restore ${renamed}` }).click();
  await expect(page.getByRole('button', { name: `Archive ${renamed}` })).toBeVisible();
});

test("the API's reason for refusing an account appears under its field", async ({ page, signIn, uniqueName }) => {
  const name = uniqueName('Taken');
  await signIn('admin', 'accounts/new');
  const add = async () => {
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Currency').selectOption('AUD');
    await page.getByRole('button', { name: 'Save' }).click();
  };
  await add();
  await page.getByRole('link', { name: 'Add account' }).click();
  await add();

  await expect(page.getByText('Another account, possibly an archived one, already has this name.')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name);
});

test('a member sees the accounts but no way to change them', async ({ page, signIn }) => {
  await signIn('member', 'accounts');

  await expect(page.getByRole('row', { name: 'Holiday savings' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add account' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Archive Holiday savings' })).toBeHidden();
});

test('a member who opens the form directly is told it is for admins', async ({ page, signIn }) => {
  await signIn('member', 'accounts/new');

  await expect(page.getByText('Only an admin can change accounts.')).toBeVisible();
});
