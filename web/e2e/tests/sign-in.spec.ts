// SPDX-License-Identifier: AGPL-3.0-only

import { cognito, sessionTimeoutMinutes } from '../src/environment.ts';
import { expect, test } from './fixtures.ts';

const signedOut = `${cognito.domain}/logout?*`;

test('signing in returns to the page that was asked for', async ({ page, signIn }) => {
  await signIn('member', 'accounts');

  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
});

test('signing out ends the Cognito session too', async ({ page, signIn }) => {
  await signIn('member');
  await expect(page.getByText('Test Member')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();

  await page.waitForURL(signedOut);
  await page.goto('accounts');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('a disabled user is signed straight out', async ({ page }) => {
  await page.goto('');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'disabled' }).click();

  await page.waitForURL(signedOut);
});

test('tokens are never stored where they outlive the page (SEC-12a)', async ({ page, context, signIn }) => {
  await signIn('admin');
  await page.getByRole('link', { name: 'Accounts' }).click();
  await expect(page.getByRole('row', { name: 'Holiday savings' })).toBeVisible();

  expect(await context.storageState({ indexedDB: true })).toEqual({ cookies: [], origins: [] });
  // eslint-disable-next-line no-restricted-globals -- checks that nothing is stored
  expect(await page.evaluate(() => Object.entries(sessionStorage))).toEqual([]);
});

test('no activity signs the user out (SEC-12c)', async ({ page, signIn }) => {
  await page.clock.install();
  await signIn('member');

  await page.clock.fastForward((sessionTimeoutMinutes - 1) * 60_000);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.clock.fastForward(61_000);

  await page.waitForURL(signedOut);
});

test('the suite notices when the Content Security Policy blocks something (SEC-11c)', async ({ page, policyViolations }) => {
  await page.goto('signin');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'globalThis.injected = true';
    document.head.append(script);
  });

  await expect.poll(() => policyViolations.length).toBe(1);
  expect(policyViolations.pop()).toContain('script-src');
});
