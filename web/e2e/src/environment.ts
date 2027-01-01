// SPDX-License-Identifier: AGPL-3.0-only

export const sitePort = 4173;
export const apiPort = 4174;
/** localhost, not 127.0.0.1: browsers treat both as secure, but only this one is exempt from HTTPS upgrades everywhere. */
export const siteOrigin = `http://localhost:${String(sitePort)}`;

/** The pretend imports bucket, which the API's test host also plays. Another origin, as in AWS. */
export const importsOrigin = `http://localhost:${String(apiPort)}`;

/** The pretend Cognito. Requests to these hosts never leave the browser: tests/fixtures.ts answers them. */
export const cognito = {
  idp: 'https://cognito-idp.e2e.invalid',
  domain: 'https://spend-tracker.auth.e2e.invalid',
  clientId: 'e2eclient',
};

/** The shortest the apps accept. */
export const sessionTimeoutMinutes = 5;

/** From backend/tests/SpendTracker.SecurityTests/TestSupport/TestUsers.cs. */
export const users = {
  member: { subject: '00000000-0000-4000-8000-000000000001', email: 'member@example.test' },
  admin: { subject: '00000000-0000-4000-8000-000000000002', email: 'admin@example.test' },
  disabled: { subject: '00000000-0000-4000-8000-000000000003', email: 'disabled@example.test' },
} as const;
export type UserName = keyof typeof users;
