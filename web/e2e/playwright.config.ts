// SPDX-License-Identifier: AGPL-3.0-only

import { defineConfig } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { apiPort, siteOrigin } from './src/environment.ts';

const ci = Boolean(process.env['CI']);
const originSecret = randomBytes(32).toString('hex');

/** One suite, run against both apps: `--project=react` or `--project=angular` picks one. */
export default defineConfig({
  testDir: 'tests',
  forbidOnly: ci,
  fullyParallel: true,
  // A flaky test is a bug, so nothing is retried.
  retries: 0,
  reporter: 'list',
  timeout: 30_000,
  use: {
    // E2E_CHANNEL=msedge or chrome uses an installed browser instead of Playwright's own.
    channel: process.env['E2E_CHANNEL'],
    locale: 'en-AU',
    // Recordings hold tokens (SEC-18), so none are made.
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  projects: (['react', 'angular'] as const).map((name) => ({ name, use: { baseURL: `${siteOrigin}/${name}/` } })),
  webServer: [
    {
      command: 'dotnet run -c Release --project backend/tests/SpendTracker.E2eHost',
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      env: { ASPNETCORE_URLS: `http://127.0.0.1:${String(apiPort)}`, OriginVerify__Secret: originSecret, Logging__LogLevel__Default: 'Warning' },
      // Answers 403 without the origin secret, which counts as started.
      url: `http://127.0.0.1:${String(apiPort)}/api/health`,
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      command: 'node src/server.ts',
      env: { E2E_ORIGIN_SECRET: originSecret },
      url: `${siteOrigin}/react/config.json`,
      reuseExistingServer: false,
    },
  ],
});
